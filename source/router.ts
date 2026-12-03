import type {
  AiAdapter,
  AiContext,
  CapabilityKind,
  Model,
  RouteCandidate,
  RouteDecision,
  RoutePolicy,
  RouteRule,
} from "./types.ts"
import {AiError, AI_ERRORS} from "./errors.ts"
import {ModelCatalog} from "./catalog.ts"
import {ProviderRegistry} from "./providers/registry.ts"
import {hashJson} from "./utils/crypto.ts"
import {estimateTokens} from "./utils/tokens.ts"

export interface RouteInput {
  capability: CapabilityKind
  provider?: string
  model?: string
  prompt?: string
  contextTokens?: number
  requireTools?: boolean
  requireStructuredOutputs?: boolean
  residency?: string[]
  maxCost?: number
  policy?: string
  tenantId?: string | null
  requestId: string
  context?: AiContext
}

export interface RouteExplanation {
  decision: RouteDecision
  candidates: RouteCandidate[]
  policy: RoutePolicy
}

export interface RouterOptions {
  weights?: {cost: number; latency: number; quality: number}
}

const DEFAULT_POLICY: RoutePolicy = {
  id: "builtin",
  createdAt: "2026-01-01T00:00:00.000Z",
  updatedAt: "2026-01-01T00:00:00.000Z",
  name: "default",
  version: 1,
  rules: [{
    capability: "chat",
    weightCost: 0.3,
    weightLatency: 0.2,
    weightQuality: 0.5,
  }],
  fallback: [],
  degradation: [],
  signedHash: null,
}

export class Router {
  constructor(
    private readonly adapter: AiAdapter,
    private readonly catalog: ModelCatalog,
    private readonly providers: ProviderRegistry,
    private readonly options: RouterOptions = {},
  ) {}

  async seed(): Promise<void> {
    if (await this.adapter.routePolicies.count() > 0) return
    await this.adapter.routePolicies.create({...DEFAULT_POLICY, signedHash: hashJson(DEFAULT_POLICY)})
  }

  async policy(name = "default"): Promise<RoutePolicy> {
    const policy = await this.adapter.routePolicies.findOne({name})
    if (policy) return policy
    await this.seed()
    return (await this.adapter.routePolicies.findOne({name})) ?? DEFAULT_POLICY
  }

  async route(input: RouteInput): Promise<{decision: RouteDecision; policy: RoutePolicy}> {
    const explanation = await this.explain(input)
    const decision = await this.adapter.routeDecisions.create({
      requestId: input.requestId,
      tenantId: input.context?.tenantId ?? input.tenantId ?? null,
      capability: explanation.decision.capability,
      policy: explanation.decision.policy,
      policyVersion: explanation.decision.policyVersion,
      candidates: explanation.decision.candidates,
      selected: explanation.decision.selected,
      provider: explanation.decision.provider,
      reason: explanation.decision.reason,
      estimatedCost: explanation.decision.estimatedCost,
      currency: explanation.decision.currency,
      fallback: explanation.decision.fallback,
      degraded: explanation.decision.degraded,
      degradation: explanation.decision.degradation ?? null,
      constraints: explanation.decision.constraints,
      explainedAt: explanation.decision.explainedAt,
    })
    return {decision, policy: explanation.policy}
  }

  /** Pure decision, never calls a provider and never writes usage. */
  async explain(input: RouteInput): Promise<RouteExplanation> {
    const policy = await this.policy(input.policy)
    const models = await this.catalog.list({capability: input.capability})
    const requestedProvider = input.provider
    const requestedModel = input.model
    const inputTokens = estimateTokens(input.prompt ?? "")
    const residency = input.residency ?? []
    const constraints: Record<string, unknown> = {
      capability: input.capability,
      provider: requestedProvider ?? null,
      model: requestedModel ?? null,
      requireTools: Boolean(input.requireTools),
      requireStructuredOutputs: Boolean(input.requireStructuredOutputs),
      residency,
      contextTokens: input.contextTokens ?? inputTokens,
      maxCost: input.maxCost ?? null,
    }

    const candidates: RouteCandidate[] = []
    const rejected: string[] = []
    for (const model of models) {
      if (requestedProvider && model.provider !== requestedProvider) continue
      if (requestedModel) {
        const matches = model.modelId === requestedModel || model.name === requestedModel
        if (!matches) continue
      }
      if (!this.providers.names().includes(model.provider)) {
        rejected.push(`${model.name}:provider-not-configured`)
        continue
      }
      if (!this.providers.supports(model.provider, input.capability)) {
        rejected.push(`${model.name}:provider-capability`)
        continue
      }
      if (input.requireTools && !model.capabilities.tools) {
        rejected.push(`${model.name}:tools`)
        continue
      }
      if (input.requireStructuredOutputs && !model.capabilities.structuredOutputs) {
        rejected.push(`${model.name}:structured-outputs`)
        continue
      }
      const contextTokens = input.contextTokens ?? inputTokens
      if (model.contextWindow > 0 && contextTokens > model.contextWindow) {
        rejected.push(`${model.name}:context`)
        continue
      }
      const modelResidency = model.residency ?? []
      if (residency.length > 0 && modelResidency.length > 0 && !residency.some(region => modelResidency.includes(region))) {
        rejected.push(`${model.name}:residency`)
        continue
      }
      let estimatedCost = 0
      try {
        const price = this.catalog.priceFor(model, "input-token")
        estimatedCost = inputTokens * price.amount
      } catch {
        estimatedCost = 0
      }
      if (input.maxCost !== undefined && estimatedCost > input.maxCost) {
        rejected.push(`${model.name}:max-cost`)
        continue
      }
      const quality = model.quality ?? 0.5
      const latency = model.latencyP95Ms ?? 1_000
      const rule = this.ruleFor(policy, input.capability)
      const weightCost = rule?.weightCost ?? this.options.weights?.cost ?? 0.3
      const weightLatency = rule?.weightLatency ?? this.options.weights?.latency ?? 0.2
      const weightQuality = rule?.weightQuality ?? this.options.weights?.quality ?? 0.5
      const normalizedCost = Math.min(1, estimatedCost / 0.02)
      const normalizedLatency = Math.min(1, latency / 2_000)
      const score = (quality * weightQuality) - (normalizedCost * weightCost) - (normalizedLatency * weightLatency)
      candidates.push({
        modelId: model.name,
        provider: model.provider,
        score: Number(score.toFixed(6)),
        estimatedCost,
        estimatedLatencyMs: latency,
        constraintsSatisfied: [
          "capability", "provider", "context",
          ...(model.capabilities.tools ? ["tools"] : []),
          ...(model.capabilities.structuredOutputs ? ["structured-outputs"] : []),
          ...(modelResidency.length ? modelResidency.map(region => `residency:${region}`) : []),
        ],
      })
    }
    if (candidates.length === 0) {
      throw new AiError(AI_ERRORS.ROUTE_NO_CANDIDATE, {
        capability: input.capability,
        requestedProvider,
        requestedModel,
        rejected,
        hint: "Assouplissez les contraintes ou déclarez un fournisseur compatible.",
      })
    }
    candidates.sort((left, right) => right.score - left.score || left.estimatedCost - right.estimatedCost || left.modelId.localeCompare(right.modelId))
    const selected = candidates[0]
    const selectedModel = await this.catalog.resolve(selected.modelId)
    const fallback = candidates.slice(1, 5).map(candidate => candidate.modelId)
    const degraded = input.requireTools === true && !selectedModel.capabilities.tools
    const decision: RouteDecision = {
      id: "preview",
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      requestId: input.requestId,
      tenantId: input.context?.tenantId ?? input.tenantId ?? null,
      capability: input.capability,
      policy: policy.name,
      policyVersion: policy.version,
      candidates,
      selected: selected.modelId,
      provider: selected.provider,
      reason: `Meilleur score (${selected.score}) pour ${input.capability}${requestedModel ? ` sur ${requestedModel}` : ""}`,
      estimatedCost: selected.estimatedCost,
      currency: (selectedModel.prices.find(price => price.unit === "input-token") ?? selectedModel.prices[0])?.currency ?? "USD",
      fallback,
      degraded,
      degradation: degraded ? "tools-disabled" : null,
      constraints,
      explainedAt: new Date().toISOString(),
    }
    return {decision, candidates, policy}
  }

  private ruleFor(policy: RoutePolicy, capability: CapabilityKind): RouteRule | undefined {
    return policy.rules.find(rule => !rule.capability || rule.capability === capability) ?? policy.rules[0]
  }

  /** Ordered fallback chain: decision fallbacks then configured provider fallback. */
  fallbackChain(decision: RouteDecision, configured: string[] = []): string[] {
    return [...new Set([...decision.fallback, ...configured])]
  }

  async recordDegradation(decisionId: string, reason: string): Promise<void> {
    await this.adapter.routeDecisions.update(decisionId, {degraded: true, degradation: reason})
  }

  async history(requestId: string): Promise<RouteDecision[]> {
    return this.adapter.routeDecisions.findMany({requestId}, {orderBy: "createdAt"})
  }

  /** Versioned policy upsert with an integrity hash. */
  async definePolicy(input: Omit<RoutePolicy, "id" | "createdAt" | "updatedAt" | "signedHash">): Promise<RoutePolicy> {
    const signedHash = hashJson({name: input.name, version: input.version, rules: input.rules, fallback: input.fallback})
    const existing = await this.adapter.routePolicies.findOne({name: input.name})
    if (existing) {
      return (await this.adapter.routePolicies.update(existing.id, {...input, signedHash}))!
    }
    return this.adapter.routePolicies.create({...input, signedHash})
  }
}
