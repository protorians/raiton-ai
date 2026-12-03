import type {
  AiAdapter,
  AiContext,
  AiHealthReport,
  AiModuleConfig,
  AiModuleConfigInput,
  FakeProviderOptions,
} from "./types.ts"
import {CONTRACT_VERSION, RAITON_SUPPORTED_RANGE, normalizeCapability, resolveAiConfig, validateCapabilityComposition, validateSecrets} from "./config.ts"
import {MemoryAiAdapter} from "./adapters/memory.ts"
import {AI_ERRORS, AiError} from "./errors.ts"
import {ModelCatalog} from "./catalog.ts"
import {ProviderRegistry} from "./providers/registry.ts"
import {Router} from "./router.ts"
import {UsageService} from "./usage.ts"
import {CacheService} from "./cache.ts"
import {PromptService} from "./prompts.ts"
import {ToolService} from "./tools.ts"
import {GuardrailService} from "./guardrails.ts"
import {StreamManager} from "./streaming.ts"
import {GovernanceService, LocalSecretResolver, type SecretResolver} from "./governance.ts"
import {Gateway, type GatewayEvent} from "./gateway.ts"
import {EvalService} from "./evals.ts"
import {ExperimentService} from "./experiments.ts"
import {BatchService} from "./batches.ts"
import {CompatService} from "./compat.ts"
import {WebhookService} from "./webhooks.ts"
import {AiEventPublisher, AI_EVENTS} from "./events.ts"

export interface AiKernelOptions {
  adapter?: AiAdapter
  fake?: FakeProviderOptions
  fetchImpl?: typeof fetch
  now?: () => number
  validateSecrets?: boolean
  secretResolver?: SecretResolver
  onEvent?: (event: GatewayEvent) => void
  publisher?: AiEventPublisher
}

export class AiKernel {
  readonly config: AiModuleConfig
  readonly adapter: AiAdapter
  readonly catalog: ModelCatalog
  readonly providers: ProviderRegistry
  readonly router: Router
  readonly usage: UsageService
  readonly cache: CacheService
  readonly prompts: PromptService
  readonly tools: ToolService
  readonly guardrails: GuardrailService
  readonly streams: StreamManager
  readonly governance: GovernanceService
  readonly gateway: Gateway
  readonly evals: EvalService
  readonly experiments: ExperimentService
  readonly batches: BatchService
  readonly compat: CompatService
  readonly webhooks: WebhookService
  readonly events: AiEventPublisher
  readonly secrets: SecretResolver

  constructor(config: AiModuleConfig, adapter: AiAdapter, options: AiKernelOptions = {}) {
    this.config = config
    this.adapter = adapter
    this.secrets = options.secretResolver ?? new LocalSecretResolver()
    this.catalog = new ModelCatalog(adapter, config.defaultProvider)
    this.providers = new ProviderRegistry(config, adapter, {fake: options.fake, fetchImpl: options.fetchImpl})
    this.router = new Router(adapter, this.catalog, this.providers)
    this.usage = new UsageService(adapter, this.catalog, config)
    this.cache = new CacheService(adapter, config)
    this.prompts = new PromptService(adapter, config)
    this.tools = new ToolService(adapter, config)
    this.guardrails = new GuardrailService(adapter, config)
    this.streams = new StreamManager(adapter, config)
    this.governance = new GovernanceService(adapter, config, this.secrets)
    this.events = options.publisher ?? new AiEventPublisher()
    this.gateway = new Gateway(
      adapter, config, this.catalog, this.providers, this.router, this.usage, this.cache,
      this.prompts, this.tools, this.guardrails, this.streams, this.governance,
      {onEvent: options.onEvent, publisher: this.events},
    )
    this.evals = new EvalService(adapter, this.gateway)
    this.experiments = new ExperimentService(adapter)
    this.batches = new BatchService(adapter, this.gateway)
    this.compat = new CompatService(this.gateway, this.catalog)
    this.webhooks = new WebhookService(adapter)
    this.cache.setEmbedder(async text => {
      const result = await this.gateway.embed({
        model: config.cache.embeddingModel ?? config.defaultModel,
        input: text,
        normalize: true,
      }, {tenantId: null})
      return result.embeddings[0] ?? []
    })
    this.guardrails.setModerator(async text => {
      const provider = this.providers.names().find(name => this.providers.supports(name, "moderate"))
      if (!provider) throw new AiError(AI_ERRORS.GUARDRAIL_UNAVAILABLE, {rule: "moderation"})
      return this.providers.invoke(provider, "moderate", adapter => adapter.moderate!({model: "fake-moderate", input: text}))
    })
  }

  validate(options: {secrets?: boolean} = {}): this {
    const supported = this.adapter.capabilities.map(capability => normalizeCapability(capability))
    for (const capability of this.config.capabilities) {
      if (capability === "foundation") continue
      if (!supported.includes(capability)) {
        throw new AiError(AI_ERRORS.ADAPTER_INCOMPLETE, {
          capability,
          supported: this.adapter.capabilities,
          adapter: this.adapter.name,
        })
      }
    }
    validateCapabilityComposition(this.config)
    if (options.secrets !== false) validateSecrets(this.config)
    return this
  }

  /** Seed the built-in catalog, policies, quotas and demo prompt (idempotent). */
  async seed(): Promise<void> {
    await this.catalog.seed()
    await this.router.seed()
    await this.guardrails.seed()
    if (this.config.usage.defaultBudget !== undefined) {
      await this.usage.defineQuota({
        tenantId: null,
        principalId: null,
        keyId: null,
        dimension: "cost",
        limit: this.config.usage.defaultBudget,
        window: "month",
        windowStart: new Date().toISOString(),
        hard: true,
      })
    }
    if (this.config.usage.defaultTokens !== undefined) {
      await this.usage.defineQuota({
        tenantId: null,
        principalId: null,
        keyId: null,
        dimension: "tokens",
        limit: this.config.usage.defaultTokens,
        window: "month",
        windowStart: new Date().toISOString(),
        hard: true,
      })
    }
  }

  async health(): Promise<AiHealthReport> {
    const checks: AiHealthReport["checks"] = []
    const supported = this.adapter.capabilities.map(capability => normalizeCapability(capability))
    for (const capability of this.config.capabilities) {
      if (capability === "foundation") continue
      if (!supported.includes(capability)) {
        checks.push({
          name: `capability:${capability}`,
          status: "fail",
          message: "Capacité non prise en charge par l'adaptateur",
          remediation: "Régénérez l'adaptateur pour cette capacité.",
        })
      }
    }
    for (const [name, provider] of Object.entries(this.config.providers)) {
      if (provider.kind === "fake" || provider.kind === "ollama") continue
      if (provider.apiKeyEnv && !process.env[provider.apiKeyEnv]) {
        checks.push({
          name: `secret:${provider.apiKeyEnv}`,
          status: "fail",
          message: `Secret absent pour le fournisseur ${name}`,
          remediation: `Définissez ${provider.apiKeyEnv} ou utilisez le preset fake.`,
        })
      }
    }
    checks.push({name: "contract-version", status: "pass", message: CONTRACT_VERSION})
    checks.push({name: "raiton-range", status: "pass", message: RAITON_SUPPORTED_RANGE})
    const pending = await this.pendingMigrations()
    checks.push(pending.length
      ? {name: "migrations", status: "warn", message: `${pending.length} migration(s) en attente`, remediation: "Exécutez `raiton ai migrate apply`."}
      : {name: "migrations", status: "pass", message: "Aucune migration en attente"})
    const providers = await this.providers.healthAll()
    for (const provider of providers) {
      if (provider.status === "unhealthy") {
        checks.push({
          name: `provider:${provider.name}`,
          status: "warn",
          message: provider.message ?? "Fournisseur indisponible",
          remediation: "Vérifiez la configuration réseau et la santé du fournisseur.",
        })
      }
    }
    const status = checks.some(check => check.status === "fail")
      ? "unhealthy"
      : checks.some(check => check.status === "warn")
        ? "degraded"
        : "healthy"
    return {
      status,
      mode: this.config.mode,
      adapter: this.adapter.name,
      capabilities: this.config.capabilities,
      contractVersion: CONTRACT_VERSION,
      migrations: {applied: 0, pending},
      providers,
      checks,
    }
  }

  async pendingMigrations(): Promise<string[]> {
    const applied = await this.adapter.models.count()
    if (applied === 0 && this.config.capabilities.length > 1) return ["001-ai-foundation:bootstrap"]
    return []
  }

  async migrate(): Promise<{applied: string[]}> {
    const pending = await this.pendingMigrations()
    await this.seed()
    return {applied: pending}
  }

  async doctor(): Promise<AiHealthReport> {
    return this.health()
  }

  async invalidateCache(options: {tenantId?: string | null; model?: string; promptVersion?: string; policyVersion?: number} = {}): Promise<number> {
    return this.cache.invalidate(options)
  }

  async routeExplain(input: {capability?: any; provider?: string; model?: string; prompt?: string}, ctx: AiContext = {}) {
    return this.gateway.explain(input, ctx)
  }

  async chat(input: Parameters<Gateway["chat"]>[0], ctx: AiContext = {}) {
    return this.gateway.chat(input, ctx)
  }

  async embed(input: Parameters<Gateway["embed"]>[0], ctx: AiContext = {}) {
    return this.gateway.embed(input, ctx)
  }

  async listModels(filter: Parameters<ModelCatalog["list"]>[0] = {}) {
    return this.catalog.list(filter)
  }

  async logEvent(name: keyof typeof AI_EVENTS, payload: Record<string, unknown>, metadata: {tenantId?: string | null; actorId?: string; correlationId?: string | null} = {}) {
    return this.events.publish(AI_EVENTS[name] as any, payload, metadata)
  }
}

export function createAiKernel(input: AiModuleConfigInput | AiModuleConfig = {}, options: AiKernelOptions = {}): AiKernel {
  const isResolved = (value: any): value is AiModuleConfig =>
    Boolean(value && value.provider && value.providers && value.routing && value.cache && value.usage)
  const config = isResolved(input) ? input : resolveAiConfig(input)
  const adapter = options.adapter ?? new MemoryAiAdapter()
  return new AiKernel(config, adapter, options).validate({secrets: options.validateSecrets})
}

/** Process-wide runtime consumed by CQRS handlers, controllers and the CLI. */
export class AiRuntime {
  private static _instance: AiKernel | null = null

  static get current(): AiKernel | null {
    return this._instance
  }

  static configure(input: AiModuleConfigInput | AiModuleConfig, options: AiKernelOptions = {}): AiKernel {
    const kernel = createAiKernel(input, options)
    this._instance = kernel
    return kernel
  }

  static use(kernel: AiKernel): AiKernel {
    this._instance = kernel
    return kernel
  }

  static require(): AiKernel {
    if (!this._instance) {
      throw new AiError(AI_ERRORS.CONFIG_INVALID, {
        hint: "Montez AiPlugin ou appelez AiRuntime.configure() avant d'utiliser @raiton/ai.",
      })
    }
    return this._instance
  }

  static reset(): void {
    this._instance = null
  }
}
