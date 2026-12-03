import type {
  AiAdapter,
  AiModuleConfig,
  CapabilityKind,
  FakeProviderOptions,
  ProviderAdapter,
  ProviderCapabilities,
  ProviderConfig,
  ProviderHealth,
  ProviderHealthReport,
} from "../types.ts"
import {AiError, AI_ERRORS, isAiError} from "../errors.ts"
import {FakeProvider} from "./fake.ts"
import {AzureProvider, HttpProvider} from "./http.ts"

export interface ProviderRegistryOptions {
  fake?: FakeProviderOptions
  fetchImpl?: typeof fetch
}

interface CircuitState {
  failures: number
  openedAt?: number
  halfOpen: boolean
}

const CAPABILITY_METHOD: Record<CapabilityKind, keyof ProviderAdapter> = {
  chat: "chat",
  embed: "embed",
  rerank: "rerank",
  image: "image",
  transcribe: "transcribe",
  speech: "speech",
  moderate: "moderate",
  vision: "chat",
}

export class ProviderRegistry {
  private readonly adapters = new Map<string, ProviderAdapter>()
  private readonly circuits = new Map<string, CircuitState>()

  constructor(
    readonly config: AiModuleConfig,
    private readonly adapter?: AiAdapter,
    private readonly options: ProviderRegistryOptions = {},
  ) {
    for (const [name, provider] of Object.entries(config.providers)) {
      this.adapters.set(name, this.create(name, provider))
    }
  }

  private create(name: string, provider: ProviderConfig): ProviderAdapter {
    if (provider.kind === "fake") return new FakeProvider(this.options.fake, name)
    const baseUrl = provider.baseUrl!
    const common = {
      kind: provider.kind,
      name,
      baseUrl,
      apiKeyEnv: provider.apiKeyEnv,
      headers: provider.headers,
      timeoutMs: provider.timeoutMs,
      region: provider.region,
      residency: provider.residency,
      fetchImpl: this.options.fetchImpl,
    }
    if (provider.kind === "azure") return new AzureProvider(common)
    return new HttpProvider(common)
  }

  get(name: string): ProviderAdapter {
    const adapter = this.adapters.get(name)
    if (!adapter) throw new AiError(AI_ERRORS.PROVIDER_CONFIG_INVALID, {provider: name, hint: "Fournisseur non déclaré."})
    return adapter
  }

  list(): ProviderAdapter[] {
    return [...this.adapters.values()]
  }

  names(): string[] {
    return [...this.adapters.keys()]
  }

  capabilitiesOf(name: string): ProviderCapabilities {
    return this.get(name).capabilities
  }

  supports(name: string, capability: CapabilityKind): boolean {
    const capabilities = this.capabilitiesOf(name)
    return Boolean((capabilities as any)[capability])
  }

  async invoke<T>(name: string, capability: CapabilityKind, work: (adapter: ProviderAdapter) => Promise<T>): Promise<T> {
    const adapter = this.get(name)
    const method = CAPABILITY_METHOD[capability]
    if (typeof (adapter as any)[method] !== "function") {
      throw new AiError(AI_ERRORS.MODEL_CAPABILITY_UNSUPPORTED, {provider: name, capability})
    }
    this.assertCircuit(name)
    const provider = this.config.providers[name]
    const retry = provider?.retry ?? {maxAttempts: 1, baseDelayMs: 0, maxDelayMs: 0, jitter: false}
    let attempt = 0
    let lastError: unknown
    while (attempt < Math.max(1, retry.maxAttempts)) {
      attempt += 1
      try {
        const result = await work(adapter)
        this.onSuccess(name)
        return result
      } catch (error) {
        lastError = error
        const aiError = isAiError(error) ? error : new AiError(AI_ERRORS.PROVIDER_UNAVAILABLE, {cause: String((error as any)?.message ?? error)})
        if (!aiError.retryable || attempt >= retry.maxAttempts) {
          this.onFailure(name)
          throw aiError
        }
        const retryAfterSeconds = Number((aiError.details as any)?.retryAfterSeconds)
        const retryAfterMs = Number.isFinite(retryAfterSeconds) && retryAfterSeconds > 0 ? retryAfterSeconds * 1000 : 0
        const delay = Math.min(
          retry.maxDelayMs,
          Math.max(retry.baseDelayMs * 2 ** (attempt - 1), retryAfterMs),
        )
        const jitter = retry.jitter ? Math.floor(Math.random() * retry.baseDelayMs) : 0
        await new Promise(resolve => setTimeout(resolve, delay + jitter))
      }
    }
    this.onFailure(name)
    throw lastError
  }

  private assertCircuit(name: string): void {
    const state = this.circuits.get(name)
    if (!state || state.failures < 5) return
    const openedAt = state.openedAt ?? 0
    if (Date.now() - openedAt > 30_000) {
      state.halfOpen = true
      return
    }
    throw new AiError(AI_ERRORS.PROVIDER_UNAVAILABLE, {provider: name, circuit: "open"})
  }

  private onSuccess(name: string): void {
    this.circuits.set(name, {failures: 0, halfOpen: false})
  }

  private onFailure(name: string): void {
    const state = this.circuits.get(name) ?? {failures: 0, halfOpen: false}
    state.failures += 1
    if (state.failures >= 5) state.openedAt = Date.now()
    this.circuits.set(name, state)
  }

  async health(name: string): Promise<ProviderHealthReport> {
    const adapter = this.get(name)
    let report: ProviderHealthReport
    try {
      report = adapter.health ? await adapter.health() : {status: "healthy"}
    } catch (error: any) {
      report = {status: "unhealthy", message: String(error?.message ?? error)}
    }
    if (this.adapter) {
      const previous = await this.adapter.providerHealth.findOne({provider: name})
      const record: Omit<ProviderHealth, "id" | "createdAt" | "updatedAt"> = {
        provider: name,
        status: report.status,
        latencyMs: report.latencyMs,
        errorRate: report.status === "healthy" ? 0 : 1,
        circuit: (this.circuits.get(name)?.failures ?? 0) >= 5 ? "open" : "closed",
        checkedAt: new Date().toISOString(),
        message: report.message ?? null,
      }
      if (previous) await this.adapter.providerHealth.update(previous.id, record)
      else await this.adapter.providerHealth.create(record)
    }
    return report
  }

  async healthAll(): Promise<Array<{name: string; kind: string; status: string; latencyMs?: number; message?: string}>> {
    return Promise.all(this.names().map(async name => {
      const report = await this.health(name)
      return {name, kind: this.get(name).kind, ...report}
    }))
  }
}
