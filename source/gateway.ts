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
import {estimateCost, estimateMessagesTokens, estimateTokens} from "./utils/tokens.ts"
import {AiEventPublisher, AI_EVENTS} from "./events.ts"
import {assertCapability} from "./capabilities.ts"
import {AI_SCOPES, assertScopes, scopesForContract} from "./scopes.ts"
import {metrics, withSpan} from "raiton/framework"

export interface GatewayEvent {
  name: string
  payload: Record<string, unknown>
}

export interface GatewayOptions {
  onEvent?: (event: GatewayEvent) => void
  publisher?: AiEventPublisher
}

interface ResolvedModel {
  model: Model
  provider: string
}

interface IdempotencyClaim {
  replay: Record<string, unknown> | null
  commit: (result: Record<string, unknown>) => Promise<void>
  abort: () => Promise<void>
}

const NOOP_CLAIM: IdempotencyClaim = {
  replay: null,
  commit: async () => {},
  abort: async () => {},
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

  private emit(name: string, payload: Record<string, unknown>, ctx: AiContext = {}): void {
    try {
      this.options.onEvent?.({name, payload})
    } catch {
      // Observability never breaks the data path.
    }
    const event = Object.values(AI_EVENTS).find(candidate => candidate.name === name)
    if (event) void this.publish(event, payload, ctx)
  }

  private async publish(
    event: {name: string; version: number},
    payload: Record<string, unknown>,
    ctx: AiContext = {},
  ): Promise<void> {
    if (!this.options.publisher) return
    await this.options.publisher.publish(event, payload, {
      tenantId: ctx.tenantId ?? undefined,
      actorId: ctx.principalId ?? undefined,
      correlationId: ctx.correlationId ?? undefined,
    })
  }

  private recordOperation(input: {
    capability: string
    status: "succeeded" | "failed"
    started: number
    provider?: string
    model?: string
    cached?: boolean
  }): void {
    const labels = {
      capability: input.capability,
      status: input.status,
      ...(input.provider ? {provider: input.provider} : {}),
      ...(input.model ? {model: input.model} : {}),
      ...(input.cached !== undefined ? {cached: input.cached} : {}),
    }
    metrics.increment("ai_requests_total", labels)
    metrics.observe("ai_request_duration_seconds", (Date.now() - input.started) / 1000, labels)
  }

  private async traced<T>(
    name: string,
    attributes: Record<string, any>,
    work: (span: any) => Promise<T>,
    options: {record?: boolean} = {},
  ): Promise<T> {
    const started = Date.now()
    let status: "succeeded" | "failed" = "failed"
    try {
      return await withSpan(name, async span => {
        for (const [key, value] of Object.entries(attributes)) {
          if (value !== undefined && value !== null) span.setAttribute(key, value)
        }
        const result = await work(span)
        status = "succeeded"
        return result
      }, {attributes})
    } finally {
      if (options.record !== false) {
        this.recordOperation({
          capability: attributes.capability ?? "unknown",
          status,
          started,
          provider: attributes.provider,
          model: attributes.model,
          cached: attributes.cached,
        })
      }
    }
  }

  private async publishRoute(decision: RouteDecision, capability: string, ctx: AiContext): Promise<void> {
    await this.publish(AI_EVENTS.AiRouteDecided, {
      requestId: decision.requestId,
      capability,
      selected: decision.selected,
      provider: decision.provider,
      estimatedCost: decision.estimatedCost,
      fallback: decision.fallback,
    }, ctx)
  }

  private publishGuardrails(decisions: GuardrailDecision[], ctx: AiContext): void {
    for (const decision of decisions) {
      if (decision.allowed && decision.findings.length === 0) continue
      void this.publish(AI_EVENTS.AiGuardrailTriggered, {
        requestId: decision.requestId,
        rule: decision.rule,
        action: decision.action,
        allowed: decision.allowed,
        stage: decision.stage,
      }, ctx)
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

  private readonly idempotencyLocks = new Map<string, Promise<void>>()

  private idempotencyLockKey(key: string, ctx: AiContext, scope: string): string {
    return `${ctx.tenantId ?? "public"}:${ctx.principalId ?? "-"}:${scope}:${key}`
  }

  /**
   * Claim an idempotency key atomically before any provider call. Concurrent
   * callers in this process wait for the producer; a completed record replays
   * the same result; a different payload is a stable conflict. An abandoned
   * in-flight record older than the reservation TTL may be reclaimed.
   */
  private async beginIdempotency(key: string | undefined, ctx: AiContext, scope: string, payloadHash: string): Promise<IdempotencyClaim> {
    if (!key) {
      if (this.config.usage.requireIdempotency) {
        throw new AiError(AI_ERRORS.CONFIG_INVALID, {
          field: "Idempotency-Key",
          hint: "Une clé d'idempotence est obligatoire pour les appels facturables.",
        })
      }
      return NOOP_CLAIM
    }
    const lockKey = this.idempotencyLockKey(key, ctx, scope)
    const pending = this.idempotencyLocks.get(lockKey)
    if (pending) await pending
    let release!: () => void
    const lock = new Promise<void>(resolve => { release = resolve })
    this.idempotencyLocks.set(lockKey, lock)
    let released = false
    const finish = () => {
      if (released) return
      released = true
      this.idempotencyLocks.delete(lockKey)
      release()
    }
    try {
      const where = {key, tenantId: ctx.tenantId ?? null, scope}
      const existing = await this.adapter.idempotencyRecords.findOne(where)
      if (existing) {
        if (existing.payloadHash !== payloadHash) {
          throw new AiError(AI_ERRORS.IDEMPOTENCY_CONFLICT, {key, scope})
        }
        if (existing.status === "completed") {
          finish()
          return {...NOOP_CLAIM, replay: existing.result ?? {}}
        }
        const age = Date.now() - Date.parse(existing.updatedAt)
        if (age <= this.config.usage.reservationTtlSeconds * 1000) {
          throw new AiError(AI_ERRORS.IDEMPOTENCY_CONFLICT, {key, scope, reason: "in-flight"})
        }
        await this.adapter.idempotencyRecords.update(existing.id, {payloadHash, status: "in-flight", result: null})
      } else {
        await this.adapter.idempotencyRecords.create({...where, payloadHash, result: null, status: "in-flight"})
      }
      return {
        replay: null,
        commit: async result => {
          try {
            const record = await this.adapter.idempotencyRecords.findOne(where)
            if (record) await this.adapter.idempotencyRecords.update(record.id, {status: "completed", result})
          } finally {
            finish()
          }
        },
        abort: async () => {
          try {
            const record = await this.adapter.idempotencyRecords.findOne(where)
            if (record && record.status === "in-flight") await this.adapter.idempotencyRecords.delete(record.id)
          } finally {
            finish()
          }
        },
      }
    } catch (error) {
      finish()
      throw error
    }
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
    assertCapability(this.config, "tools", {surface: "rest", operation: "ai.chat.tools"})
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
    assertCapability(this.config, "prompts", {surface: "rest", operation: "ai.chat.prompt"})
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
    topP?: number
    stop?: string[]
    seed?: number
    toolChoice?: ChatInput["toolChoice"]
    tools: Array<{name: string; inputSchema: Record<string, unknown>}>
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
        topP: args.topP ?? null,
        stop: args.stop ?? null,
        seed: args.seed ?? null,
        toolChoice: args.toolChoice ?? null,
        responseSchema: args.outputSchema,
      },
      tools: args.tools,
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

  /** Reserve budget/quota before any billable call. Fail closed when enabled. */
  private async reserveUsage(ctx: AiContext, requestId: string, amounts: {cost?: number; tokens?: number}): Promise<BudgetReservation[]> {
    if (!this.config.capabilities.includes("usage")) return []
    return this.usage.reserve(ctx, requestId, amounts)
  }

  private estimateModelCost(model: Model, amounts: {inputTokens?: number; outputTokens?: number; units?: number}): number {
    return this.catalog.costOf(model, {
      inputTokens: amounts.inputTokens ?? 0,
      outputTokens: amounts.outputTokens ?? 0,
      units: amounts.units,
    }).amount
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
    assertCapability(this.config, "routing", {surface: "rest", operation: "ai.chat"})
    assertScopes(ctx, [AI_SCOPES.chat, AI_SCOPES.compat], {surface: "gateway", operation: "ai.chat", alternatives: true})
    const attributes: Record<string, any> = {capability: "chat", tenantId: ctx.tenantId ?? undefined}
    return this.traced("ai.chat", attributes, async span => {
      const result = await this.chatOperation(input, ctx)
      attributes.provider = result.provider
      attributes.model = result.model
      attributes.cached = result.cached
      span.setAttribute("ai.request_id", result.requestId)
      span.setAttribute("ai.provider", result.provider)
      span.setAttribute("ai.model", result.model)
      span.setAttribute("ai.cost", result.cost.amount)
      span.setAttribute("ai.cached", result.cached)
      return result
    })
  }

  private async chatOperation(input: ChatInput, ctx: AiContext = {}): Promise<ChatResult> {
    const started = Date.now()
    const prompt = await this.promptMessages(input, ctx)
    const explicitTools = await this.resolveTools(input.tools)
    const toolNames = [...new Set([...prompt.toolNames, ...explicitTools.names])]
    const toolDefinitions = toolNames.length
      ? await Promise.all(toolNames.map(name => this.tools.get(name)))
      : []
    const payloadHash = hashJson({input, ctx: {tenantId: ctx.tenantId, principalId: ctx.principalId}})
    const idempotencyKey = input.idempotencyKey ?? ctx.idempotencyKey ?? undefined
    const claim = await this.beginIdempotency(idempotencyKey, ctx, "chat", payloadHash)
    if (claim.replay && (claim.replay as any).content !== undefined) return claim.replay as unknown as ChatResult

    const request = await this.createRequest({
      capability: "chat",
      ctx,
      model: input.model,
      provider: input.provider,
      idempotencyKey,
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
      void this.publishRoute(decision, "chat", ctx)
      this.publishGuardrails(inspected.decisions, ctx)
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
        topP: input.topP,
        stop: input.stop,
        seed: input.seed,
        toolChoice: input.toolChoice,
        tools: toolDefinitions.map(definition => ({name: definition.name, inputSchema: definition.inputSchema})),
        outputSchema: prompt.outputSchema,
      })
      const cacheWanted = input.cache === true
        && this.config.cache.enabled
        && (this.config.cache.allowCreative || (input.temperature ?? 0) < 1)
      if (cacheWanted) {
        const cacheText = inspected.messages.map(message => message.content).join("\n")
        let hit = await this.cache.get(key, {
          tenantId: ctx.tenantId,
          principalScope: ctx.principalId ?? ctx.keyId ?? null,
          text: cacheText,
        })
        if (!hit.hit && this.config.cache.semantic) {
          hit = await this.cache.semanticGet({
            tenantId: ctx.tenantId,
            principalScope: ctx.principalId ?? ctx.keyId ?? null,
            text: cacheText,
            key,
            model: decision.selected,
            promptVersion: prompt.promptVersion,
            policyVersion: decision.policyVersion,
          })
        }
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
          void this.publish(AI_EVENTS.AiCacheHit, {requestId: request.id, model: decision.selected, avoidedCost: avoided}, ctx)
          void this.publish(AI_EVENTS.AiUsageRecorded, {
            requestId: request.id,
            model: decision.selected,
            provider: decision.provider,
            amount: 0,
            currency: this.config.usage.currency,
          }, ctx)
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
          await claim.commit(result as any)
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
            topP: input.topP,
            stop: input.stop,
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
      this.publishGuardrails(inspectedOutput.decisions, ctx)
      void this.publish(AI_EVENTS.AiUsageRecorded, {
        requestId: request.id,
        model: effectiveModel.name,
        provider: effectiveProvider,
        amount: cost.amount,
        currency: cost.currency,
      }, ctx)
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
      await claim.commit(result as any)
      this.emit("ai.chat.completed", {
        requestId: request.id,
        provider: effectiveProvider,
        model: effectiveModel.name,
        amount: cost.amount,
        currency: cost.currency,
      }, ctx)
      return result
    } catch (error) {
      const aiError = isAiError(error) ? error : new AiError(AI_ERRORS.PROVIDER_BAD_RESPONSE, {cause: String((error as any)?.message ?? error)})
      // A failed call must not poison the key: a retry with the same payload is allowed.
      await claim.abort()
      await this.adapter.requests.update(request.id, {status: "failed", errorCode: aiError.code})
      this.emit("ai.chat.failed", {requestId: request.id, code: aiError.code, provider: input.provider}, ctx)
      throw aiError
    }
  }

  async chatStream(input: ChatInput, ctx: AiContext = {}): Promise<{sessionId: string; requestId: string; events: AsyncIterable<StreamEvent>; route: RouteDecision}> {
    assertCapability(this.config, "streaming", {surface: "rest", operation: "ai.chat.stream"})
    assertScopes(ctx, scopesForContract("ai.chat.stream"), {surface: "gateway", operation: "ai.chat.stream", alternatives: true})
    const attributes: Record<string, any> = {capability: "chat", stream: true, tenantId: ctx.tenantId ?? undefined}
    return this.traced("ai.chat.stream", attributes, async span => {
      const result = await this.chatStreamOperation(input, ctx)
      attributes.provider = result.route.provider
      attributes.model = result.route.selected
      span.setAttribute("ai.request_id", result.requestId)
      span.setAttribute("ai.session_id", result.sessionId)
      span.setAttribute("ai.provider", result.route.provider)
      span.setAttribute("ai.model", result.route.selected)
      return result
    }, {record: false})
  }

  private async chatStreamOperation(input: ChatInput, ctx: AiContext = {}): Promise<{sessionId: string; requestId: string; events: AsyncIterable<StreamEvent>; route: RouteDecision}> {
    const prompt = await this.promptMessages(input, ctx)
    const explicitTools = await this.resolveTools(input.tools)
    const toolNames = [...new Set([...prompt.toolNames, ...explicitTools.names])]
    const toolDefinitions = toolNames.length
      ? await Promise.all(toolNames.map(name => this.tools.get(name)))
      : []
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
    void this.publishRoute(decision, "chat", ctx)
    this.publishGuardrails(inspected.decisions, ctx)
    const model = await this.modelFor(decision)
    await this.guardProvider(decision.provider, "chat", ctx)
    const started = Date.now()
    const estimate = estimateCost(
      this.estimatedInputTokens(inspected.messages),
      input.maxTokens ?? 1024,
      (model.model.prices.find(price => price.unit === "input-token") ?? model.model.prices[0])?.amount ?? 0,
      (model.model.prices.find(price => price.unit === "output-token") ?? model.model.prices[0])?.amount ?? 0,
    )
    let reservations: BudgetReservation[]
    try {
      reservations = await this.reserveUsage(ctx, request.id, {
        cost: estimate,
        tokens: this.estimatedInputTokens(inspected.messages) + (input.maxTokens ?? 1024),
      })
    } catch (error) {
      const aiError = isAiError(error) ? error : new AiError(AI_ERRORS.BILLING_UNAVAILABLE, {cause: String((error as any)?.message ?? error)})
      await this.adapter.requests.update(request.id, {status: "failed", errorCode: aiError.code})
      throw aiError
    }
    const session = await this.streams.open(request.id, ctx)
    const cancelController = new AbortController()
    this.streams.register(session.id, cancelController)
    await this.adapter.requests.update(request.id, {
      routeDecisionId: decision.id, streamSessionId: session.id, model: decision.selected, provider: decision.provider, status: "running",
    })
    const provider = this.providers.get(decision.provider)
    if (!provider.stream) {
      await this.usage.refund(reservations)
      await this.adapter.requests.update(request.id, {status: "failed", errorCode: AI_ERRORS.MODEL_CAPABILITY_UNSUPPORTED.code})
      throw new AiError(AI_ERRORS.MODEL_CAPABILITY_UNSUPPORTED, {capability: "streaming", provider: decision.provider})
    }
    let guardText = ""
    const source = provider.stream({
      model: model.model.modelId,
      messages: inspected.messages,
      temperature: input.temperature,
      maxTokens: input.maxTokens,
      topP: input.topP,
      stop: input.stop,
      seed: input.seed,
      tools: toolDefinitions.map(definition => ({
        name: definition.name,
        description: definition.description,
        inputSchema: definition.inputSchema,
        strict: definition.strict,
      })),
      toolChoice: input.toolChoice,
      stream: true,
      signal: cancelController.signal,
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
    const tracked = this.accountStream(events, {
      requestId: request.id,
      ctx,
      provider: decision.provider,
      model: model.model,
      started,
      reservations,
      promptVersion: prompt.promptVersion,
    })
    return {sessionId: session.id, requestId: request.id, events: tracked, route: decision}
  }

  /** Account a streaming call: settle the reservation, usage and terminal status. */
  private async *accountStream(
    source: AsyncIterable<StreamEvent>,
    input: {
      requestId: string
      ctx: AiContext
      provider: string
      model: Model
      started: number
      reservations: BudgetReservation[]
      promptVersion: string | null
    },
  ): AsyncGenerator<StreamEvent> {
    const reservations = input.reservations
    let usage = {inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0, reasoningTokens: 0, units: 0}
    let completed = false
    let errored = false
    let terminal: "closed" | "failed" | "cancelled" = "failed"
    try {
      for await (const event of source) {
        if (event.type === "usage") {
          usage = {...usage, ...(event.data as any)}
        }
        if (event.type === "end") completed = true
        if (event.type === "error") errored = true
        yield event
      }
      terminal = errored ? "failed" : completed ? "closed" : "cancelled"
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
      await this.adapter.requests.update(input.requestId, {
        status: terminal === "failed" ? "failed" : terminal === "cancelled" ? "cancelled" : "succeeded",
      })
      void this.publish(AI_EVENTS.AiUsageRecorded, {
        requestId: input.requestId,
        model: input.model.name,
        provider: input.provider,
        amount: cost.amount,
        currency: cost.currency,
      }, input.ctx)
      this.emit(
        terminal === "failed" ? "ai.chat.failed" : "ai.chat.completed",
        terminal === "failed"
          ? {requestId: input.requestId, code: AI_ERRORS.STREAM_DISCONNECTED.code, provider: input.provider}
          : {requestId: input.requestId, provider: input.provider, model: input.model.name, amount: cost.amount, currency: cost.currency},
        input.ctx,
      )
      this.recordOperation({
        capability: "chat",
        status: terminal === "failed" ? "failed" : "succeeded",
        started: input.started,
        provider: input.provider,
        model: input.model.name,
        cached: false,
      })
    }
  }

  async embed(input: EmbedInput, ctx: AiContext = {}): Promise<EmbedResult> {
    assertCapability(this.config, "models", {surface: "rest", operation: "ai.embed"})
    assertScopes(ctx, [AI_SCOPES.embed, AI_SCOPES.compat], {surface: "gateway", operation: "ai.embed", alternatives: true})
    const attributes: Record<string, any> = {capability: "embed", tenantId: ctx.tenantId ?? undefined}
    return this.traced("ai.embed", attributes, async span => {
      const result = await this.embedOperation(input, ctx)
      attributes.provider = result.provider
      attributes.model = result.model
      attributes.cached = result.cached
      span.setAttribute("ai.provider", result.provider)
      span.setAttribute("ai.model", result.model)
      span.setAttribute("ai.cached", result.cached)
      return result
    })
  }

  private async embedOperation(input: EmbedInput, ctx: AiContext = {}): Promise<EmbedResult> {
    const started = Date.now()
    const text = Array.isArray(input.input) ? input.input.join("\n") : input.input
    const inputTokensEstimate = (Array.isArray(input.input) ? input.input : [input.input])
      .reduce((total, item) => total + estimateTokens(item), 0)
    const payloadHash = hashJson({input, ctx: {tenantId: ctx.tenantId, principalId: ctx.principalId}})
    const idempotencyKey = input.idempotencyKey ?? ctx.idempotencyKey ?? undefined
    const claim = await this.beginIdempotency(idempotencyKey, ctx, "embed", payloadHash)
    if (claim.replay && (claim.replay as any).embeddings !== undefined) return claim.replay as unknown as EmbedResult
    const request = await this.createRequest({
      capability: "embed", ctx, model: input.model, provider: input.provider, idempotencyKey, payloadHash,
    })
    try {
      const {decision} = await this.router.route({
        capability: "embed",
        provider: input.provider,
        model: input.model,
        prompt: text,
        tenantId: ctx.tenantId,
        requestId: request.id,
        context: ctx,
      })
      void this.publishRoute(decision, "embed", ctx)
      await this.adapter.requests.update(request.id, {
        routeDecisionId: decision.id, model: decision.selected, provider: decision.provider, status: "running",
      })
      const model = await this.modelFor(decision)
      const key = this.cache.key({
        tenantId: ctx.tenantId, principalScope: ctx.principalId ?? null, provider: decision.provider,
        model: decision.selected, parameters: {dimensions: input.dimensions, normalize: input.normalize}, input: text,
      })
      if (input.cache === true && this.config.cache.enabled) {
        const hit = await this.cache.get(key, {tenantId: ctx.tenantId, principalScope: ctx.principalId ?? null})
        if (hit.hit && hit.entry) {
          await this.cache.verify(hit.entry)
          const payload = hit.entry.payload as any
          const avoidedCost = this.estimateModelCost(model.model, {inputTokens: payload.usage?.inputTokens ?? 0})
          await this.usage.record({
            requestId: request.id, tenantId: ctx.tenantId, principalId: ctx.principalId,
            organizationId: ctx.organizationId, keyId: ctx.keyId,
            provider: payload.provider ?? decision.provider, model: payload.model ?? decision.selected,
            capability: "embed", inputTokens: payload.usage?.inputTokens ?? 0, outputTokens: 0,
            latencyMs: Date.now() - started, status: "cached", amount: 0,
            currency: this.config.usage.currency, priceFingerprint: payload.cost?.priceFingerprint ?? "",
            avoidedCost,
          })
          void this.publish(AI_EVENTS.AiCacheHit, {requestId: request.id, model: decision.selected, avoidedCost}, ctx)
          void this.publish(AI_EVENTS.AiUsageRecorded, {
            requestId: request.id, model: payload.model ?? decision.selected,
            provider: payload.provider ?? decision.provider, amount: 0, currency: this.config.usage.currency,
          }, ctx)
          await this.adapter.requests.update(request.id, {status: "succeeded"})
          const hitResult: EmbedResult = {
            model: payload.model,
            provider: payload.provider,
            embeddings: payload.embeddings,
            dimensions: payload.dimensions,
            normalized: payload.normalized,
            usage: payload.usage,
            cost: {amount: 0, currency: this.config.usage.currency, priceFingerprint: payload.cost?.priceFingerprint ?? ""},
            cached: true,
          }
          await claim.commit(hitResult as any)
          return hitResult
        }
      }
      const reservations = await this.reserveUsage(ctx, request.id, {
        cost: this.estimateModelCost(model.model, {inputTokens: inputTokensEstimate}),
        tokens: inputTokensEstimate,
      })
      let call
      try {
        call = await this.callWithFallback({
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
      } catch (error) {
        await this.usage.refund(reservations)
        throw error
      }
      const result = call.result
      const cost = this.catalog.costOf(call.model, {inputTokens: result.usage.inputTokens, outputTokens: 0})
      await this.usage.settle(reservations, request.id, {cost: cost.amount, tokens: result.usage.inputTokens})
      await this.usage.record({
        requestId: request.id, tenantId: ctx.tenantId, principalId: ctx.principalId, organizationId: ctx.organizationId, keyId: ctx.keyId,
        provider: call.provider, model: call.model.name, capability: "embed",
        inputTokens: result.usage.inputTokens, outputTokens: 0, latencyMs: Date.now() - started, status: "succeeded",
        amount: cost.amount, currency: cost.currency, priceFingerprint: cost.priceFingerprint,
      })
      void this.publish(AI_EVENTS.AiUsageRecorded, {
        requestId: request.id, model: call.model.name, provider: call.provider,
        amount: cost.amount, currency: cost.currency,
      }, ctx)
      await this.adapter.requests.update(request.id, {status: "succeeded"})
      if (input.cache === true && this.config.cache.enabled) {
        await this.cache.set({
          key, tenantId: ctx.tenantId, principalScope: ctx.principalId ?? null, provider: call.provider,
          model: call.model.name, text,
          payload: {
            model: call.model.name, provider: call.provider, embeddings: result.embeddings,
            dimensions: result.dimensions, normalized: result.normalized, usage: result.usage, cost,
          },
        })
      }
      const final: EmbedResult = {
        model: call.model.name,
        provider: call.provider,
        embeddings: result.embeddings,
        dimensions: result.dimensions,
        normalized: result.normalized,
        usage: result.usage,
        cost,
        cached: false,
      }
      await claim.commit(final as any)
      return final
    } catch (error) {
      await claim.abort()
      const aiError = isAiError(error) ? error : new AiError(AI_ERRORS.PROVIDER_BAD_RESPONSE, {cause: String((error as any)?.message ?? error)})
      await this.adapter.requests.update(request.id, {status: "failed", errorCode: aiError.code})
      throw aiError
    }
  }

  async rerank(input: RerankInput, ctx: AiContext = {}): Promise<{model: string; provider: string; results: RerankResponse["results"]; cost: {amount: number; currency: string; priceFingerprint: string}}> {
    assertCapability(this.config, "models", {surface: "rest", operation: "ai.rerank"})
    assertScopes(ctx, scopesForContract("ai.rerank"), {surface: "gateway", operation: "ai.rerank", alternatives: true})
    const attributes: Record<string, any> = {capability: "rerank", tenantId: ctx.tenantId ?? undefined}
    return this.traced("ai.rerank", attributes, async span => {
      const result = await this.rerankOperation(input, ctx)
      attributes.provider = result.provider
      attributes.model = result.model
      span.setAttribute("ai.provider", result.provider)
      span.setAttribute("ai.model", result.model)
      return result
    })
  }

  private async rerankOperation(input: RerankInput, ctx: AiContext = {}): Promise<{model: string; provider: string; results: RerankResponse["results"]; cost: {amount: number; currency: string; priceFingerprint: string}}> {
    const started = Date.now()
    const inputTokensEstimate = estimateTokens(input.query) + input.documents.reduce((total, document) => total + estimateTokens(document), 0)
    const payloadHash = hashJson({input, ctx: {tenantId: ctx.tenantId, principalId: ctx.principalId}})
    const idempotencyKey = input.idempotencyKey ?? ctx.idempotencyKey ?? undefined
    const claim = await this.beginIdempotency(idempotencyKey, ctx, "rerank", payloadHash)
    if (claim.replay && (claim.replay as any).results !== undefined) return claim.replay as any
    const request = await this.createRequest({
      capability: "rerank", ctx, model: input.model, provider: input.provider, idempotencyKey, payloadHash,
    })
    try {
      const {decision} = await this.router.route({
        capability: "rerank", provider: input.provider, model: input.model,
        prompt: `${input.query}\n${input.documents.join("\n")}`, tenantId: ctx.tenantId, requestId: request.id, context: ctx,
      })
      void this.publishRoute(decision, "rerank", ctx)
      await this.adapter.requests.update(request.id, {
        routeDecisionId: decision.id, model: decision.selected, provider: decision.provider, status: "running",
      })
      const model = await this.modelFor(decision)
      const reservations = await this.reserveUsage(ctx, request.id, {
        cost: this.estimateModelCost(model.model, {inputTokens: inputTokensEstimate}),
        tokens: inputTokensEstimate,
      })
      let call
      try {
        call = await this.callWithFallback({
          decision, capability: "rerank", ctx,
          work: async (candidate, provider) => this.providers.invoke(provider, "rerank", adapter => adapter.rerank!({
            model: candidate.modelId, query: input.query, documents: input.documents, topN: input.topN,
          })),
        })
      } catch (error) {
        await this.usage.refund(reservations)
        throw error
      }
      const cost = this.catalog.costOf(call.model, {inputTokens: call.result.usage.inputTokens, outputTokens: 0})
      await this.usage.settle(reservations, request.id, {cost: cost.amount, tokens: call.result.usage.inputTokens})
      await this.usage.record({
        requestId: request.id, tenantId: ctx.tenantId, principalId: ctx.principalId, organizationId: ctx.organizationId, keyId: ctx.keyId,
        provider: call.provider, model: call.model.name, capability: "rerank", inputTokens: call.result.usage.inputTokens, outputTokens: 0,
        latencyMs: Date.now() - started, status: "succeeded", amount: cost.amount, currency: cost.currency, priceFingerprint: cost.priceFingerprint,
      })
      void this.publish(AI_EVENTS.AiUsageRecorded, {
        requestId: request.id, model: call.model.name, provider: call.provider,
        amount: cost.amount, currency: cost.currency,
      }, ctx)
      await this.adapter.requests.update(request.id, {status: "succeeded"})
      const result = {model: call.model.name, provider: call.provider, results: call.result.results, cost}
      await claim.commit(result as any)
      return result
    } catch (error) {
      await claim.abort()
      const aiError = isAiError(error) ? error : new AiError(AI_ERRORS.PROVIDER_BAD_RESPONSE, {cause: String((error as any)?.message ?? error)})
      await this.adapter.requests.update(request.id, {status: "failed", errorCode: aiError.code})
      throw aiError
    }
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
    assertCapability(this.config, "multimodal", {surface: "rest", operation: `ai.${capability}`})
    assertScopes(ctx, scopesForContract(capability === "image" ? "ai.image" : capability === "speech" ? "ai.speech" : "ai.transcribe"), {
      surface: "gateway",
      operation: `ai.${capability}`,
      alternatives: true,
    })
    const attributes: Record<string, any> = {capability, tenantId: ctx.tenantId ?? undefined}
    return this.traced(`ai.${capability}`, attributes, async span => {
      const result = await this.multimodalOperation(capability, input, ctx)
      attributes.provider = result.provider
      attributes.model = result.model
      span.setAttribute("ai.provider", result.provider)
      span.setAttribute("ai.model", result.model)
      return result
    })
  }

  private async multimodalOperation(capability: "transcribe" | "speech" | "image", input: any, ctx: AiContext): Promise<any> {
    const started = Date.now()
    const prompt = capability === "image" ? input.prompt : capability === "speech" ? input.text : "audio"
    const inputTokensEstimate = estimateTokens(prompt)
    const estimatedUnits = capability === "image"
      ? input.n ?? 1
      : capability === "speech"
        ? String(input.text ?? "").length
        : 1
    const payloadHash = hashJson({capability, input, ctx: {tenantId: ctx.tenantId, principalId: ctx.principalId}})
    const idempotencyKey = input.idempotencyKey ?? ctx.idempotencyKey ?? undefined
    const claim = await this.beginIdempotency(idempotencyKey, ctx, capability, payloadHash)
    if (claim.replay && (claim.replay as any).provider !== undefined) return claim.replay
    const request = await this.createRequest({
      capability, ctx, model: input.model, provider: input.provider, idempotencyKey, payloadHash,
    })
    try {
      const {decision} = await this.router.route({
        capability, provider: input.provider, model: input.model, prompt,
        tenantId: ctx.tenantId, requestId: request.id, context: ctx,
      })
      void this.publishRoute(decision, capability, ctx)
      await this.adapter.requests.update(request.id, {
        routeDecisionId: decision.id, model: decision.selected, provider: decision.provider, status: "running",
      })
      const model = await this.modelFor(decision)
      const reservations = await this.reserveUsage(ctx, request.id, {
        cost: this.estimateModelCost(model.model, {units: estimatedUnits}),
        tokens: inputTokensEstimate,
      })
      let call
      try {
        call = await this.callWithFallback<any>({
          decision, capability, ctx,
          work: async (candidate, provider) => this.providers.invoke<any>(provider, capability, adapter => {
            if (capability === "image") return adapter.image!({model: candidate.modelId, ...input})
            if (capability === "speech") return adapter.speech!({model: candidate.modelId, ...input})
            return adapter.transcribe!({model: candidate.modelId, ...input})
          }),
        })
      } catch (error) {
        await this.usage.refund(reservations)
        throw error
      }
      const units = (call.result.usage as any).units ?? 0
      const cost = this.catalog.costOf(call.model, {inputTokens: call.result.usage.inputTokens, outputTokens: call.result.usage.outputTokens, units})
      await this.usage.settle(reservations, request.id, {
        cost: cost.amount, tokens: call.result.usage.inputTokens + call.result.usage.outputTokens,
      })
      await this.usage.record({
        requestId: request.id, tenantId: ctx.tenantId, principalId: ctx.principalId, organizationId: ctx.organizationId, keyId: ctx.keyId,
        provider: call.provider, model: call.model.name, capability,
        inputTokens: call.result.usage.inputTokens, outputTokens: call.result.usage.outputTokens,
        units, latencyMs: Date.now() - started, status: "succeeded", amount: cost.amount, currency: cost.currency, priceFingerprint: cost.priceFingerprint,
      })
      void this.publish(AI_EVENTS.AiUsageRecorded, {
        requestId: request.id, model: call.model.name, provider: call.provider,
        amount: cost.amount, currency: cost.currency,
      }, ctx)
      await this.adapter.requests.update(request.id, {status: "succeeded"})
      const result = {...call.result, provider: call.provider, cost}
      await claim.commit(result as any)
      return result
    } catch (error) {
      await claim.abort()
      const aiError = isAiError(error) ? error : new AiError(AI_ERRORS.PROVIDER_BAD_RESPONSE, {cause: String((error as any)?.message ?? error)})
      await this.adapter.requests.update(request.id, {status: "failed", errorCode: aiError.code})
      throw aiError
    }
  }

  async moderate(input: {text: string; model?: string; provider?: string; idempotencyKey?: string}, ctx: AiContext = {}): Promise<{flagged: boolean; categories: Record<string, boolean>; scores: Record<string, number>; provider: string; model: string}> {
    assertCapability(this.config, "guardrails", {surface: "rest", operation: "ai.moderate"})
    assertScopes(ctx, scopesForContract("ai.moderate"), {surface: "gateway", operation: "ai.moderate", alternatives: true})
    const attributes: Record<string, any> = {capability: "moderate", tenantId: ctx.tenantId ?? undefined}
    return this.traced("ai.moderate", attributes, async span => {
      const result = await this.moderateOperation(input, ctx)
      attributes.provider = result.provider
      attributes.model = result.model
      span.setAttribute("ai.provider", result.provider)
      span.setAttribute("ai.model", result.model)
      return result
    })
  }

  private async moderateOperation(input: {text: string; model?: string; provider?: string; idempotencyKey?: string}, ctx: AiContext = {}): Promise<{flagged: boolean; categories: Record<string, boolean>; scores: Record<string, number>; provider: string; model: string}> {
    const started = Date.now()
    const inputTokensEstimate = estimateTokens(input.text)
    const payloadHash = hashJson({input, ctx: {tenantId: ctx.tenantId, principalId: ctx.principalId}})
    const idempotencyKey = input.idempotencyKey ?? ctx.idempotencyKey ?? undefined
    const claim = await this.beginIdempotency(idempotencyKey, ctx, "moderate", payloadHash)
    if (claim.replay && (claim.replay as any).flagged !== undefined) return claim.replay as any
    const request = await this.createRequest({
      capability: "moderate", ctx, model: input.model, provider: input.provider, idempotencyKey, payloadHash,
    })
    try {
      const {decision} = await this.router.route({capability: "moderate", provider: input.provider, model: input.model, prompt: input.text, tenantId: ctx.tenantId, requestId: request.id, context: ctx})
      void this.publishRoute(decision, "moderate", ctx)
      const model = await this.modelFor(decision)
      const reservations = await this.reserveUsage(ctx, request.id, {
        cost: this.estimateModelCost(model.model, {inputTokens: inputTokensEstimate}),
        tokens: inputTokensEstimate,
      })
      let call
      try {
        call = await this.callWithFallback({
          decision, capability: "moderate", ctx,
          work: async (candidate, provider) => this.providers.invoke(provider, "moderate", adapter => adapter.moderate!({model: candidate.modelId, input: input.text})),
        })
      } catch (error) {
        await this.usage.refund(reservations)
        throw error
      }
      const cost = this.catalog.costOf(call.model, {inputTokens: call.result.usage.inputTokens, outputTokens: 0})
      await this.usage.settle(reservations, request.id, {cost: cost.amount, tokens: call.result.usage.inputTokens})
      await this.usage.record({
        requestId: request.id, tenantId: ctx.tenantId, principalId: ctx.principalId, organizationId: ctx.organizationId, keyId: ctx.keyId,
        provider: call.provider, model: call.model.name, capability: "moderate",
        inputTokens: call.result.usage.inputTokens, outputTokens: 0,
        latencyMs: Date.now() - started, status: "succeeded", amount: cost.amount, currency: cost.currency, priceFingerprint: cost.priceFingerprint,
      })
      void this.publish(AI_EVENTS.AiUsageRecorded, {
        requestId: request.id, model: call.model.name, provider: call.provider,
        amount: cost.amount, currency: cost.currency,
      }, ctx)
      await this.adapter.requests.update(request.id, {status: "succeeded"})
      const result = {...call.result, provider: call.provider, model: call.model.name}
      await claim.commit(result as any)
      return result
    } catch (error) {
      await claim.abort()
      const aiError = isAiError(error) ? error : new AiError(AI_ERRORS.PROVIDER_BAD_RESPONSE, {cause: String((error as any)?.message ?? error)})
      await this.adapter.requests.update(request.id, {status: "failed", errorCode: aiError.code})
      throw aiError
    }
  }

  async explain(input: {capability?: AiRequest["capability"]; provider?: string; model?: string; prompt?: string}, ctx: AiContext = {}): Promise<RouteDecision> {
    assertCapability(this.config, "routing", {surface: "rest", operation: "ai.route.explain"})
    assertScopes(ctx, scopesForContract("ai.route.explain"), {surface: "gateway", operation: "ai.route.explain", alternatives: true})
    const capability = input.capability ?? "chat"
    return this.traced("ai.route.explain", {capability: "explain", tenantId: ctx.tenantId ?? undefined}, async span => {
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
      span.setAttribute("ai.model", decision.selected)
      span.setAttribute("ai.provider", decision.provider)
      return decision
    })
  }
}
