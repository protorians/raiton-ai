import type {
  AiAdapter,
  AiContext,
  AiModuleConfig,
  AiRequest,
  BudgetReservation,
  CacheEntry,
  ChatInput,
  ChatResponse,
  ChatResult,
  Completion,
  EmbedInput,
  EmbedResult,
  EmbeddingResponse,
  GuardrailDecision,
  Model,
  ProviderWireMessage,
  RerankInput,
  RerankResponse,
  RouteCandidate,
  RouteDecision,
  StreamEvent,
  ToolCall,
  ToolDefinition,
  UsageRecord,
} from "./types.ts"
import {AiError, AI_ERRORS, isAiError} from "./errors.ts"
import {ModelCatalog} from "./catalog.ts"
import {ProviderRegistry} from "./providers/registry.ts"
import {Router} from "./router.ts"
import {UsageService} from "./usage.ts"
import {CacheService} from "./cache.ts"
import {PromptService} from "./prompts.ts"
import {ToolService} from "./tools.ts"
import {GuardrailService} from "./guardrails.ts"
import {StreamManager} from "./streaming.ts"
import {GovernanceService} from "./governance.ts"
import {hashJson, randomId} from "./utils/crypto.ts"
import {estimateCost, estimateMessagesTokens, roundAmount} from "./utils/tokens.ts"

export interface GatewayEvent {
  name: string
  payload: Record<string, unknown>
}

export interface GatewayOptions {
  onEvent?: (event: GatewayEvent) => void
}

interface ResolvedModel {
  model: Model
  provider: string
}

const CAPABILITY_ALLOWED = new Set(["chat", "embed", "rerank", "image", "transcribe", "speech", "moderate", "vision"])

export class Gateway {
  constructor(
    private readonly adapter: AiAdapter,
    private readonly config: AiModuleConfig,
    private readonly catalog: ModelCatalog,
    private readonly providers: ProviderRegistry,
    private readonly router: Router,
    private readonly usage: UsageService,
    private readonly cache: CacheService,
    private readonly prompts: PromptService,
    private readonly tools: ToolService,
    private readonly guardrails: GuardrailService,
    private readonly streams: StreamManager,
    private readonly governance: GovernanceService,
    private readonly options: GatewayOptions = {},
  ) {}

  private emit(name: string, payload: Record<string, unknown>): void {
    try {
      this.options.onEvent?.({name, payload})
    } catch {
      // Observability never breaks the data path.
    }
  }

  private async createRequest(input: {
    capability: AiRequest["capability"]
    ctx: AiContext
    model?: string
    provider?: string
    idempotencyKey?: string
    payloadHash?: string
    streamSessionId?: string | null
    promptVersion?: string | null
  }): Promise<AiRequest> {
    return this.adapter.requests.create({
      tenantId: input.ctx.tenantId ?? null,
      principalId: input.ctx.principalId ?? null,
      organizationId: input.ctx.organizationId ?? null,
      keyId: input.ctx.keyId ?? null,
      capability: input.capability,
      provider: input.provider ?? null,
      model: input.model ?? null,
      promptVersion: input.promptVersion ?? null,
      status: "pending",
      idempotencyKey: input.idempotencyKey ?? null,
      payloadHash: input.payloadHash ?? null,
      routeDecisionId: null,
      streamSessionId: input.streamSessionId ?? null,
      correlationId: input.ctx.correlationId ?? null,
      errorCode: null,
    })
  }

  private async checkIdempotency(key: string | undefined, ctx: AiContext, scope: string, payloadHash: string): Promise<Record<string, unknown> | null> {
    if (!key) {
      if (this.config.usage.requireIdempotency) {
        throw new AiError(AI_ERRORS.CONFIG_INVALID, {
          field: "Idempotency-Key",
          hint: "Une clé d'idempotence est obligatoire pour les appels facturables.",
        })
      }
      return null
    }
    const existing = await this.adapter.idempotencyRecords.findOne({key, tenantId: ctx.tenantId ?? null, scope})
    if (!existing) return null
    if (existing.payloadHash !== payloadHash) {
      throw new AiError(AI_ERRORS.IDEMPOTENCY_CONFLICT, {key, scope})
    }
    if (existing.status === "in-flight") {
      throw new AiError(AI_ERRORS.IDEMPOTENCY_CONFLICT, {key, scope, reason: "in-flight"})
    }
    return existing.result ?? {}
  }

  private async storeIdempotency(key: string | undefined, ctx: AiContext, scope: string, payloadHash: string, result: Record<string, unknown>): Promise<void> {
    if (!key) return
    const existing = await this.adapter.idempotencyRecords.findOne({key, tenantId: ctx.tenantId ?? null, scope})
    const data = {
      key,
      tenantId: ctx.tenantId ?? null,
      scope,
      payloadHash,
      result,
      status: "completed" as const,
    }
    if (existing) await this.adapter.idempotencyRecords.update(existing.id, data)
    else await this.adapter.idempotencyRecords.create(data)
  }

  private async resolveModel(modelName: string | undefined, provider?: string): Promise<ResolvedModel | null> {
    if (!modelName) return null
    try {
      const model = await this.catalog.resolve(modelName)
      return {model, provider: provider ?? model.provider}
    } catch (error) {
      if (isAiError(error) && error.code === AI_ERRORS.MODEL_NOT_FOUND.code && provider) {
        const scoped = await this.catalog.resolveForProvider(provider, modelName)
        if (scoped) return {model: scoped, provider}
      }
      throw error
    }
  }

  private async resolveTools(tools: ChatInput["tools"]): Promise<{names: string[]; definitions: ToolDefinition[]}> {
    if (!tools?.length) return {names: [], definitions: []}
    const definitions: ToolDefinition[] = []
    for (const tool of tools) {
      if (typeof tool === "string") definitions.push(await this.tools.get(tool))
      else definitions.push(await this.tools.register({
        name: tool.name,
        description: tool.description,
        inputSchema: tool.inputSchema,
        strict: tool.strict,
        sideEffect: tool.sideEffect,
        scopes: tool.scopes,
        timeoutMs: tool.timeoutMs,
      }))
    }
    return {names: definitions.map(definition => definition.name), definitions}
  }

  private async promptMessages(input: ChatInput, ctx: AiContext): Promise<{
    messages: ProviderWireMessage[]
    outputSchema: Record<string, unknown> | null
    toolNames: string[]
    promptVersion: string | null
    warnings: string[]
  }> {
    if (!input.promptName) {
      const messages = input.messages ?? (input.prompt ? [{role: "user" as const, content: input.prompt}] : [])
      if (messages.length === 0) throw new AiError(AI_ERRORS.PROMPT_RENDER_FAILED, {reason: "empty-prompt"})
      return {messages, outputSchema: input.responseSchema ?? null, toolNames: [], promptVersion: null, warnings: []}
    }
    const version = await this.prompts.resolve(input.promptName, {
      version: input.promptVersion,
      tenantId: ctx.tenantId,
      principalId: ctx.principalId,
      locale: ctx.locale,
    })
    const rendered = this.prompts.render(version, input.variables ?? {}, {locale: ctx.locale})
    const messages = rendered.messages.map(message => ({
      role: message.role,
      content: message.content,
      origin: message.role === "system" ? "system" as const : "user" as const,
    }))
    if (input.prompt) messages.push({role: "user", content: input.prompt, origin: "user"})
    return {
      messages,
      outputSchema: input.responseSchema ?? rendered.outputSchema,
      toolNames: rendered.tools,
      promptVersion: `${version.name}@${version.version}`,
      warnings: rendered.warnings,
    }
  }

  private estimatedInputTokens(messages: ProviderWireMessage[]): number {
    return estimateMessagesTokens(messages.map(message => ({role: message.role, content: message.content})))
  }

  private cacheKey(args: {
    ctx: AiContext
    provider: string
    model: string
    promptVersion: string | null
    policyVersion: number | null
    messages: ProviderWireMessage[]
    temperature?: number
    maxTokens?: number
    tools: string[]
    outputSchema: Record<string, unknown> | null
  }): string {
    return this.cache.key({
      tenantId: args.ctx.tenantId,
      principalScope: args.ctx.principalId ?? args.ctx.keyId ?? null,
      provider: args.provider,
      model: args.model,
      promptVersion: args.promptVersion,
      policyVersion: args.policyVersion,
      locale: args.ctx.locale,
      parameters: {
        temperature: args.temperature ?? 0,
        maxTokens: args.maxTokens ?? null,
        responseSchema: args.outputSchema,
      },
      tools: args.tools.map(name => ({name, inputSchema: {}})),
      input: args.messages.map(message => `${message.role}:${message.content}`).join("\n"),
    })
  }

  private async modelFor(decision: RouteDecision): Promise<ResolvedModel> {
    const model = await this.catalog.resolve(decision.selected)
    return {model, provider: decision.provider}
  }

  private async guardProvider(provider: string, capability: AiRequest["capability"], ctx: AiContext): Promise<void> {
    const providerConfig = this.config.providers[provider]
    await this.governance.assertAllowed({
      provider,
      providerKind: providerConfig?.kind ?? "fake",
      baseUrl: providerConfig?.baseUrl,
      residency: providerConfig?.residency,
      capability,
      context: ctx,
    })
  }

  private candidateChain(decision: RouteDecision): RouteCandidate[] {
    const ordered = [...decision.candidates].sort((left, right) =>
      left.modelId === decision.selected ? -1 : right.modelId === decision.selected ? 1 : right.score - left.score)
    return ordered
  }

  private async callWithFallback<T>(args: {
    decision: RouteDecision
    capability: AiRequest["capability"]
    ctx: AiContext
    work: (model: Model, provider: string) => Promise<T>
  }): Promise<{result: T; model: Model; provider: string; degraded: string | null}> {
    const errors: Array<{provider: string; code: string}> = []
    const chain = this.candidateChain(args.decision)
    const attempted = new Set<string>()
    for (const candidate of chain) {
      if (attempted.has(`${candidate.provider}:${candidate.modelId}`)) continue
      attempted.add(`${candidate.provider}:${candidate.modelId}`)
      try {
        await this.guardProvider(candidate.provider, args.capability, args.ctx)
        const model = await this.catalog.resolve(candidate.modelId)
        const result = await args.work(model, candidate.provider)
        const degraded = candidate.modelId === args.decision.selected
          ? null
          : `fallback:${candidate.modelId}`
        if (degraded) this.emit("ai.route.degraded", {requestId: args.decision.requestId, from: args.decision.selected, to: candidate.modelId})
        return {result, model, provider: candidate.provider, degraded}
      } catch (error) {
        const aiError = isAiError(error) ? error : new AiError(AI_ERRORS.PROVIDER_UNAVAILABLE, {cause: String((error as any)?.message ?? error)})
        errors.push({provider: candidate.provider, code: aiError.code})
        if (!aiError.retryable) throw aiError
        if (candidate.modelId === chain[chain.length - 1]?.modelId) {
          throw new AiError(AI_ERRORS.ROUTE_FALLBACK_EXHAUSTED, {errors})
        }
      }
    }
    throw new AiError(AI_ERRORS.ROUTE_FALLBACK_EXHAUSTED, {errors})
  }

  async chat(input: ChatInput, ctx: AiContext = {}): Promise<ChatResult> {
    const started = Date.now()
    const prompt = await this.promptMessages(input, ctx)
    const explicitTools = await this.resolveTools(input.tools)
    const toolNames = [...new Set([...prompt.toolNames, ...explicitTools.names])]
    const toolDefinitions = toolNames.length
      ? await Promise.all(toolNames.map(name => this.tools.get(name)))
      : []
    const payloadHash = hashJson({input, ctx: {tenantId: ctx.tenantId, principalId: ctx.principalId}})
    const cached = await this.checkIdempotency(input.idempotencyKey ?? ctx.idempotencyKey ?? undefined, ctx, "chat", payloadHash)
    if (cached && (cached as any).content !== undefined) return cached as unknown as ChatResult

    const request = await this.createRequest({
      capability: "chat",
      ctx,
      model: input.model,
      provider: input.provider,
      idempotencyKey: input.idempotencyKey ?? ctx.idempotencyKey ?? undefined,
      payloadHash,
      promptVersion: prompt.promptVersion,
    })
    try {
      const inspected = await this.guardrails.inspectInput({
        requestId: request.id,
        messages: prompt.messages,
        capability: "chat",
        model: input.model,
        prompt: input.promptName,
        tenantId: ctx.tenantId,
        policy: (input as any).guardrailPolicy,
      })
      const modelRef = await this.resolveModel(input.model, input.provider)
      const routeRequestedModel = modelRef?.model.name ?? input.model
      const {decision} = await this.router.route({
        capability: "chat",
        provider: input.provider,
        model: routeRequestedModel,
        prompt: inspected.messages.map(message => message.content).join("\n"),
        contextTokens: this.estimatedInputTokens(inspected.messages),
        requireTools: toolNames.length > 0,
        requireStructuredOutputs: Boolean(prompt.outputSchema),
        residency: this.config.governance.residency,
        maxCost: this.config.routing.maxCostPerRequest,
        tenantId: ctx.tenantId,
        requestId: request.id,
        context: ctx,
      })
      await this.adapter.requests.update(request.id, {routeDecisionId: decision.id, model: decision.selected, provider: decision.provider, status: "running"})
      const selected = await this.modelFor(decision)

      const key = this.cacheKey({
        ctx,
        provider: decision.provider,
        model: decision.selected,
        promptVersion: prompt.promptVersion,
        policyVersion: decision.policyVersion,
        messages: inspected.messages,
        temperature: input.temperature,
        maxTokens: input.maxTokens,
        tools: toolNames,
        outputSchema: prompt.outputSchema,
      })
      const cacheWanted = input.cache === true && this.config.cache.enabled
      if (cacheWanted) {
        const hit = await this.cache.get(key, {
          tenantId: ctx.tenantId,
          principalScope: ctx.principalId ?? ctx.keyId ?? null,
          text: inspected.messages.map(message => message.content).join("\n"),
        })
        if (hit.hit && hit.entry) {
          await this.cache.verify(hit.entry)
          const payload = hit.entry.payload as any
          const avoided = estimateCost(payload.usage?.inputTokens ?? 0, payload.usage?.outputTokens ?? 0,
            this.catalog.priceFor(selected.model, "input-token").amount,
            this.catalog.priceFor(selected.model, "output-token").amount)
          await this.usage.record({
            requestId: request.id,
            tenantId: ctx.tenantId,
            principalId: ctx.principalId,
            organizationId: ctx.organizationId,
            keyId: ctx.keyId,
            provider: decision.provider,
            model: decision.selected,
            capability: "chat",
            promptVersion: prompt.promptVersion,
            inputTokens: payload.usage?.inputTokens ?? 0,
            outputTokens: payload.usage?.outputTokens ?? 0,
            latencyMs: Date.now() - started,
            status: "cached",
            amount: 0,
            currency: this.config.usage.currency,
            priceFingerprint: payload.cost?.priceFingerprint ?? "",
            avoidedCost: avoided,
          })
          await this.adapter.requests.update(request.id, {status: "succeeded"})
          const result: ChatResult = {
            id: payload.id,
            requestId: request.id,
            content: payload.content,
            model: payload.model,
            provider: payload.provider,
            finishReason: payload.finishReason,
            toolCalls: payload.toolCalls ?? [],
            usage: payload.usage,
            cost: {amount: 0, currency: this.config.usage.currency, priceFingerprint: payload.cost?.priceFingerprint ?? ""},
            latencyMs: Date.now() - started,
            route: decision,
            promptVersion: prompt.promptVersion,
            cached: true,
            guardrails: [],
            warnings: [...prompt.warnings, "cache-hit"],
          }
          await this.storeIdempotency(input.idempotencyKey ?? ctx.idempotencyKey ?? undefined, ctx, "chat", payloadHash, result as any)
          return result
        }
      }

      const estimatedTokens = this.estimatedInputTokens(inspected.messages) + (input.maxTokens ?? 512)
      let reservations: BudgetReservation[] = []
      if (this.config.capabilities.includes("usage")) {
        const estimate = estimateCost(
          this.estimatedInputTokens(inspected.messages),
          input.maxTokens ?? 512,
          this.catalog.priceFor(selected.model, "input-token").amount,
          this.catalog.priceFor(selected.model, "output-token").amount,
        )
        reservations = await this.usage.reserve(ctx, request.id, {cost: estimate, tokens: estimatedTokens})
      }

      let providerResponse: ChatResponse
      let effectiveModel: Model
      let effectiveProvider: string
      let degraded: string | null = null
      try {
        const call = await this.callWithFallback({
          decision,
          capability: "chat",
          ctx,
          work: async (model, provider) => this.providers.invoke(provider, "chat", adapter => adapter.chat({
            model: model.modelId,
            messages: inspected.messages,
            temperature: input.temperature,
            maxTokens: input.maxTokens,
            seed: input.seed,
            tools: toolDefinitions.map(definition => ({
              name: definition.name,
              description: definition.description,
              inputSchema: definition.inputSchema,
              strict: definition.strict,
            })),
            toolChoice: input.toolChoice,
            responseSchema: prompt.outputSchema ?? undefined,
          })),
        })
        providerResponse = call.result
        effectiveModel = call.model
        effectiveProvider = call.provider
        degraded = call.degraded
      } catch (error) {
        await this.usage.refund(reservations)
        throw error
      }

      const cost = this.catalog.costOf(effectiveModel, {
        inputTokens: providerResponse.usage.inputTokens,
        outputTokens: providerResponse.usage.outputTokens,
        units: providerResponse.usage.units,
        cacheReadTokens: providerResponse.usage.cacheReadTokens,
      })
      const latencyMs = Date.now() - started
      let toolCalls: ToolCall[]
      let inspectedOutput: {text: string; decisions: GuardrailDecision[]}
      try {
        toolCalls = await this.tools.normaliseCalls(request.id, providerResponse.toolCalls ?? [])
        inspectedOutput = await this.guardrails.inspectOutput({
          requestId: request.id,
          text: providerResponse.content,
          schema: prompt.outputSchema,
          origin: "assistant",
          capability: "chat",
          model: effectiveModel.name,
          prompt: input.promptName,
          tenantId: ctx.tenantId,
        })
      } catch (error) {
        await this.usage.settle(reservations, request.id, {
          cost: cost.amount,
          tokens: providerResponse.usage.inputTokens + providerResponse.usage.outputTokens,
        })
        await this.usage.record({
          requestId: request.id, tenantId: ctx.tenantId, principalId: ctx.principalId,
          organizationId: ctx.organizationId, keyId: ctx.keyId, provider: effectiveProvider,
          model: effectiveModel.name, capability: "chat", promptVersion: prompt.promptVersion,
          inputTokens: providerResponse.usage.inputTokens, outputTokens: providerResponse.usage.outputTokens,
          cacheReadTokens: providerResponse.usage.cacheReadTokens, cacheWriteTokens: providerResponse.usage.cacheWriteTokens,
          reasoningTokens: providerResponse.usage.reasoningTokens, latencyMs, status: "failed",
          amount: cost.amount, currency: cost.currency, priceFingerprint: cost.priceFingerprint,
        })
        await this.adapter.requests.update(request.id, {status: "failed", errorCode: isAiError(error) ? error.code : AI_ERRORS.GUARDRAIL_BLOCKED.code})
        throw error
      }
      await this.usage.settle(reservations, request.id, {
        cost: cost.amount,
        tokens: providerResponse.usage.inputTokens + providerResponse.usage.outputTokens,
      })
      await this.usage.record({
        requestId: request.id,
        tenantId: ctx.tenantId,
        principalId: ctx.principalId,
        organizationId: ctx.organizationId,
        keyId: ctx.keyId,
        provider: effectiveProvider,
        model: effectiveModel.name,
        capability: "chat",
        promptVersion: prompt.promptVersion,
        inputTokens: providerResponse.usage.inputTokens,
        outputTokens: providerResponse.usage.outputTokens,
        cacheReadTokens: providerResponse.usage.cacheReadTokens,
        cacheWriteTokens: providerResponse.usage.cacheWriteTokens,
        reasoningTokens: providerResponse.usage.reasoningTokens,
        latencyMs,
        status: "succeeded",
        amount: cost.amount,
        currency: cost.currency,
        priceFingerprint: cost.priceFingerprint,
      })
      await this.adapter.completions.create({
        requestId: request.id,
        provider: effectiveProvider,
        model: effectiveModel.name,
        capability: "chat",
        inputRef: this.config.observability.captureContent ? null : null,
        outputRef: null,
        inputHash: hashJson(inspected.messages),
        outputHash: hashJson(inspectedOutput.text),
        parameters: {temperature: input.temperature, maxTokens: input.maxTokens, tools: toolNames},
        latencyMs,
        status: "succeeded",
        trace: {
          route: decision.selected,
          fallback: degraded,
          guardrails: [...inspected.decisions, ...inspectedOutput.decisions].map(decision => decision.rule),
        },
      })

      const result: ChatResult = {
        id: providerResponse.id,
        requestId: request.id,
        content: inspectedOutput.text,
        model: effectiveModel.name,
        provider: effectiveProvider,
        finishReason: providerResponse.finishReason,
        toolCalls,
        usage: providerResponse.usage,
        cost,
        latencyMs,
        route: decision,
        promptVersion: prompt.promptVersion,
        cached: false,
        guardrails: [...inspected.decisions, ...inspectedOutput.decisions],
        degraded,
        warnings: prompt.warnings,
      }

      if (cacheWanted && !degraded && toolCalls.length === 0 && result.guardrails.every(decision => decision.allowed)) {
        await this.cache.set({
          key,
          tenantId: ctx.tenantId,
          principalScope: ctx.principalId ?? ctx.keyId ?? null,
          provider: effectiveProvider,
          model: effectiveModel.name,
          promptVersion: prompt.promptVersion,
          policyVersion: decision.policyVersion,
          text: inspected.messages.map(message => message.content).join("\n"),
          payload: {
            id: result.id,
            content: result.content,
            model: result.model,
            provider: result.provider,
            finishReason: result.finishReason,
            toolCalls: result.toolCalls,
            usage: result.usage,
            cost: result.cost,
          },
        })
      }
      await this.adapter.requests.update(request.id, {status: "succeeded", model: effectiveModel.name, provider: effectiveProvider})
      await this.storeIdempotency(input.idempotencyKey ?? ctx.idempotencyKey ?? undefined, ctx, "chat", payloadHash, result as any)
      this.emit("ai.chat.completed", {
        requestId: request.id,
        provider: effectiveProvider,
        model: effectiveModel.name,
        cost: cost.amount,
        currency: cost.currency,
      })
      return result
    } catch (error) {
      const aiError = isAiError(error) ? error : new AiError(AI_ERRORS.PROVIDER_BAD_RESPONSE, {cause: String((error as any)?.message ?? error)})
      await this.adapter.requests.update(request.id, {status: "failed", errorCode: aiError.code})
      this.emit("ai.chat.failed", {requestId: request.id, code: aiError.code})
      throw aiError
    }
  }

  async chatStream(input: ChatInput, ctx: AiContext = {}): Promise<{sessionId: string; requestId: string; events: AsyncIterable<StreamEvent>; route: RouteDecision}> {
    const prompt = await this.promptMessages(input, ctx)
    const explicitTools = await this.resolveTools(input.tools)
    const toolNames = [...new Set([...prompt.toolNames, ...explicitTools.names])]
    const request = await this.createRequest({capability: "chat", ctx, model: input.model, provider: input.provider, promptVersion: prompt.promptVersion})
    const inspected = await this.guardrails.inspectInput({
      requestId: request.id,
      messages: prompt.messages,
      capability: "chat",
      model: input.model,
      prompt: input.promptName,
      tenantId: ctx.tenantId,
    })
    const {decision} = await this.router.route({
      capability: "chat",
      provider: input.provider,
      model: input.model,
      prompt: inspected.messages.map(message => message.content).join("\n"),
      requireTools: toolNames.length > 0,
      requireStructuredOutputs: Boolean(prompt.outputSchema),
      residency: this.config.governance.residency,
      tenantId: ctx.tenantId,
      requestId: request.id,
      context: ctx,
    })
    const model = await this.modelFor(decision)
    await this.guardProvider(decision.provider, "chat", ctx)
    const session = await this.streams.open(request.id, ctx)
    await this.adapter.requests.update(request.id, {
      routeDecisionId: decision.id, streamSessionId: session.id, model: decision.selected, provider: decision.provider, status: "running",
    })
    const provider = this.providers.get(decision.provider)
    if (!provider.stream) throw new AiError(AI_ERRORS.MODEL_CAPABILITY_UNSUPPORTED, {capability: "streaming", provider: decision.provider})
    let guardText = ""
    const source = provider.stream({
      model: model.model.modelId,
      messages: inspected.messages,
      temperature: input.temperature,
      maxTokens: input.maxTokens,
      seed: input.seed,
      stream: true,
    })
    const guarded = (async function* (this: Gateway) {
      for await (const event of source) {
        if (event.type === "delta") {
          const text = String((event.data as any).content ?? "")
          guardText += text
          if (guardText.length > 200) {
            await this.guardrails.inspectOutput({
              requestId: request.id,
              text: guardText,
              origin: "assistant",
              capability: "chat",
              model: model.model.name,
              tenantId: ctx.tenantId,
            })
            guardText = ""
          }
        }
        yield event
      }
    }).call(this)
    const events = this.streams.run(session.id, guarded)
    const started = Date.now()
    const estimate = estimateCost(
      this.estimatedInputTokens(inspected.messages),
      input.maxTokens ?? 1024,
      (model.model.prices.find(price => price.unit === "input-token") ?? model.model.prices[0])?.amount ?? 0,
      (model.model.prices.find(price => price.unit === "output-token") ?? model.model.prices[0])?.amount ?? 0,
    )
    const tracked = this.accountStream(events, {
      requestId: request.id,
      ctx,
      provider: decision.provider,
      model: model.model,
      started,
      estimate,
      promptVersion: prompt.promptVersion,
    })
    return {sessionId: session.id, requestId: request.id, events: tracked, route: decision}
  }

  /** Account a streaming call: quota reservation, usage and terminal status. */
  private async *accountStream(
    source: AsyncIterable<StreamEvent>,
    input: {
      requestId: string
      ctx: AiContext
      provider: string
      model: Model
      started: number
      estimate: number
      promptVersion: string | null
    },
  ): AsyncGenerator<StreamEvent> {
    let reservations: BudgetReservation[] = []
    try {
      reservations = await this.usage.reserve(input.ctx, input.requestId, {cost: input.estimate})
    } catch {
      reservations = []
    }
    let usage = {inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0, reasoningTokens: 0, units: 0}
    let completed = false
    let terminal: "closed" | "failed" | "cancelled" = "failed"
    try {
      for await (const event of source) {
        if (event.type === "usage") {
          usage = {...usage, ...(event.data as any)}
        }
        if (event.type === "end") completed = true
        if (event.type === "end" || event.type === "heartbeat") terminal = "closed"
        yield event
      }
      terminal = completed ? "closed" : "cancelled"
    } catch (error) {
      terminal = "failed"
      throw error
    } finally {
      const cost = this.catalog.costOf(input.model, {
        inputTokens: usage.inputTokens,
        outputTokens: usage.outputTokens,
        units: usage.units,
        cacheReadTokens: usage.cacheReadTokens,
      })
      await this.usage.settle(reservations, input.requestId, {
        cost: cost.amount,
        tokens: usage.inputTokens + usage.outputTokens,
      })
      await this.usage.record({
        requestId: input.requestId,
        tenantId: input.ctx.tenantId,
        principalId: input.ctx.principalId,
        organizationId: input.ctx.organizationId,
        keyId: input.ctx.keyId,
        provider: input.provider,
        model: input.model.name,
        capability: "chat",
        promptVersion: input.promptVersion,
        inputTokens: usage.inputTokens,
        outputTokens: usage.outputTokens,
        cacheReadTokens: usage.cacheReadTokens,
        cacheWriteTokens: usage.cacheWriteTokens,
        reasoningTokens: usage.reasoningTokens,
        latencyMs: Date.now() - input.started,
        status: terminal === "closed" ? "succeeded" : terminal === "failed" ? "failed" : "partial",
        amount: cost.amount,
        currency: cost.currency,
        priceFingerprint: cost.priceFingerprint,
      })
      await this.adapter.requests.update(input.requestId, {status: terminal === "failed" ? "failed" : "succeeded"})
    }
  }

  async embed(input: EmbedInput, ctx: AiContext = {}): Promise<EmbedResult> {
    const started = Date.now()
    const request = await this.createRequest({capability: "embed", ctx, model: input.model, provider: input.provider})
    const text = Array.isArray(input.input) ? input.input.join("\n") : input.input
    const {decision} = await this.router.route({
      capability: "embed",
      provider: input.provider,
      model: input.model,
      prompt: text,
      tenantId: ctx.tenantId,
      requestId: request.id,
      context: ctx,
    })
    const model = await this.modelFor(decision)
    const key = this.cache.key({
      tenantId: ctx.tenantId, principalScope: ctx.principalId ?? null, provider: decision.provider,
      model: decision.selected, parameters: {dimensions: input.dimensions, normalize: input.normalize}, input: text,
    })
    if (input.cache === true && this.config.cache.enabled) {
      const hit = await this.cache.get(key, {tenantId: ctx.tenantId, principalScope: ctx.principalId ?? null})
      if (hit.hit && hit.entry) {
        const payload = hit.entry.payload as any
        return {
          model: payload.model,
          provider: payload.provider,
          embeddings: payload.embeddings,
          dimensions: payload.dimensions,
          normalized: payload.normalized,
          usage: payload.usage,
          cost: {amount: 0, currency: this.config.usage.currency, priceFingerprint: ""},
          cached: true,
        }
      }
    }
    const call = await this.callWithFallback({
      decision,
      capability: "embed",
      ctx,
      work: async (candidate, provider) => this.providers.invoke(provider, "embed", adapter => adapter.embed!({
        model: candidate.modelId,
        input: input.input,
        dimensions: input.dimensions,
        normalize: input.normalize,
      })),
    })
    const result = call.result
    const cost = this.catalog.costOf(call.model, {inputTokens: result.usage.inputTokens, outputTokens: 0})
    await this.usage.record({
      requestId: request.id, tenantId: ctx.tenantId, principalId: ctx.principalId, organizationId: ctx.organizationId, keyId: ctx.keyId,
      provider: call.provider, model: call.model.name, capability: "embed",
      inputTokens: result.usage.inputTokens, outputTokens: 0, latencyMs: Date.now() - started, status: "succeeded",
      amount: cost.amount, currency: cost.currency, priceFingerprint: cost.priceFingerprint,
    })
    await this.adapter.requests.update(request.id, {status: "succeeded"})
    if (input.cache === true && this.config.cache.enabled) {
      await this.cache.set({
        key, tenantId: ctx.tenantId, principalScope: ctx.principalId ?? null, provider: call.provider,
        model: call.model.name, text,
        payload: {
          model: call.model.name, provider: call.provider, embeddings: result.embeddings,
          dimensions: result.dimensions, normalized: result.normalized, usage: result.usage,
        },
      })
    }
    return {
      model: call.model.name,
      provider: call.provider,
      embeddings: result.embeddings,
      dimensions: result.dimensions,
      normalized: result.normalized,
      usage: result.usage,
      cost,
      cached: false,
    }
  }

  async rerank(input: RerankInput, ctx: AiContext = {}): Promise<{model: string; provider: string; results: RerankResponse["results"]; cost: {amount: number; currency: string; priceFingerprint: string}}> {
    const started = Date.now()
    const request = await this.createRequest({capability: "rerank", ctx, model: input.model, provider: input.provider})
    const {decision} = await this.router.route({
      capability: "rerank", provider: input.provider, model: input.model,
      prompt: `${input.query}\n${input.documents.join("\n")}`, tenantId: ctx.tenantId, requestId: request.id, context: ctx,
    })
    const call = await this.callWithFallback({
      decision, capability: "rerank", ctx,
      work: async (candidate, provider) => this.providers.invoke(provider, "rerank", adapter => adapter.rerank!({
        model: candidate.modelId, query: input.query, documents: input.documents, topN: input.topN,
      })),
    })
    const cost = this.catalog.costOf(call.model, {inputTokens: call.result.usage.inputTokens, outputTokens: 0})
    await this.usage.record({
      requestId: request.id, tenantId: ctx.tenantId, principalId: ctx.principalId, provider: call.provider,
      model: call.model.name, capability: "rerank", inputTokens: call.result.usage.inputTokens, outputTokens: 0,
      latencyMs: Date.now() - started, status: "succeeded", amount: cost.amount, currency: cost.currency, priceFingerprint: cost.priceFingerprint,
    })
    await this.adapter.requests.update(request.id, {status: "succeeded"})
    return {model: call.model.name, provider: call.provider, results: call.result.results, cost}
  }

  async transcribe(input: {provider?: string; model?: string; audio: {url?: string; base64?: string; storageRef?: string}; language?: string; timestamps?: boolean; diarization?: boolean}, ctx: AiContext = {}) {
    return this.multimodal("transcribe", input, ctx)
  }

  async speak(input: {provider?: string; model?: string; text: string; voice?: string; format?: string; speed?: number}, ctx: AiContext = {}) {
    return this.multimodal("speech", input, ctx)
  }

  async image(input: {provider?: string; model?: string; prompt: string; size?: string; quality?: string; n?: number}, ctx: AiContext = {}) {
    return this.multimodal("image", input, ctx)
  }

  private async multimodal(capability: "transcribe" | "speech" | "image", input: any, ctx: AiContext): Promise<any> {
    const started = Date.now()
    const request = await this.createRequest({capability, ctx, model: input.model, provider: input.provider})
    const prompt = capability === "image" ? input.prompt : capability === "speech" ? input.text : "audio"
    const {decision} = await this.router.route({
      capability, provider: input.provider, model: input.model, prompt,
      tenantId: ctx.tenantId, requestId: request.id, context: ctx,
    })
    const call = await this.callWithFallback<any>({
      decision, capability, ctx,
      work: async (candidate, provider) => this.providers.invoke<any>(provider, capability, adapter => {
        if (capability === "image") return adapter.image!({model: candidate.modelId, ...input})
        if (capability === "speech") return adapter.speech!({model: candidate.modelId, ...input})
        return adapter.transcribe!({model: candidate.modelId, ...input})
      }),
    })
    const units = (call.result.usage as any).units ?? 0
    const cost = this.catalog.costOf(call.model, {inputTokens: call.result.usage.inputTokens, outputTokens: call.result.usage.outputTokens, units})
    await this.usage.record({
      requestId: request.id, tenantId: ctx.tenantId, principalId: ctx.principalId, provider: call.provider,
      model: call.model.name, capability, inputTokens: call.result.usage.inputTokens, outputTokens: call.result.usage.outputTokens,
      units, latencyMs: Date.now() - started, status: "succeeded", amount: cost.amount, currency: cost.currency, priceFingerprint: cost.priceFingerprint,
    })
    await this.adapter.requests.update(request.id, {status: "succeeded"})
    return {...call.result, provider: call.provider, cost}
  }

  async moderate(input: {text: string; model?: string; provider?: string}, ctx: AiContext = {}): Promise<{flagged: boolean; categories: Record<string, boolean>; scores: Record<string, number>; provider: string; model: string}> {
    const request = await this.createRequest({capability: "moderate", ctx, model: input.model, provider: input.provider})
    const {decision} = await this.router.route({capability: "moderate", provider: input.provider, model: input.model, prompt: input.text, tenantId: ctx.tenantId, requestId: request.id, context: ctx})
    const call = await this.callWithFallback({
      decision, capability: "moderate", ctx,
      work: async (candidate, provider) => this.providers.invoke(provider, "moderate", adapter => adapter.moderate!({model: candidate.modelId, input: input.text})),
    })
    await this.adapter.requests.update(request.id, {status: "succeeded"})
    return {...call.result, provider: call.provider, model: call.model.name}
  }

  async explain(input: {capability?: AiRequest["capability"]; provider?: string; model?: string; prompt?: string}, ctx: AiContext = {}): Promise<RouteDecision> {
    const capability = input.capability ?? "chat"
    const resolvedModel = input.model ? (await this.catalog.resolve(input.model)).name : undefined
    const {decision} = await this.router.explain({
      capability,
      provider: input.provider,
      model: resolvedModel,
      prompt: input.prompt ?? "",
      tenantId: ctx.tenantId,
      requestId: randomId("explain"),
      context: ctx,
    })
    return decision
  }
}
