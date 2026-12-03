import type {
  AiAdapter,
  AiRequest,
  AuditRecord,
  BaseRecord,
  BatchJob,
  BudgetReservation,
  CacheEntry,
  CapabilityId,
  Completion,
  EvalDataset,
  EvalRun,
  Experiment,
  Feedback,
  GuardrailDecision,
  GuardrailPolicy,
  IdempotencyRecord,
  KillSwitch,
  MediaAsset,
  Model,
  ModelAlias,
  PriceBook,
  PromptTemplate,
  PromptVersion,
  Provider,
  ProviderHealth,
  Quota,
  Repository,
  RepositoryQuery,
  RouteDecision,
  RoutePolicy,
  SecretRef,
  StreamSession,
  ToolCall,
  ToolDefinition,
  UsageRecord,
  WebhookSubscription,
} from "../types.ts"

type Data<T extends BaseRecord> = Omit<T, "id" | "createdAt" | "updatedAt"> & Partial<Pick<T, "id" | "createdAt" | "updatedAt">>

function clone<T>(value: T): T {
  if (typeof structuredClone === "function") return structuredClone(value)
  return JSON.parse(JSON.stringify(value))
}

function matches<T extends BaseRecord>(record: T, where?: Partial<T>): boolean {
  if (!where) return true
  for (const [key, expected] of Object.entries(where)) {
    if (expected === undefined) continue
    const actual = (record as any)[key]
    if (expected && typeof expected === "object") {
      if (JSON.stringify(actual) !== JSON.stringify(expected)) return false
    } else if (actual !== expected) {
      return false
    }
  }
  return true
}

function compareRecords<T extends BaseRecord>(left: T, right: T, orderBy?: string): number {
  if (!orderBy) return 0
  const a = (left as any)[orderBy]
  const b = (right as any)[orderBy]
  if (a === b) return 0
  return a > b ? 1 : -1
}

export class MemoryRepository<T extends BaseRecord> implements Repository<T> {
  private readonly records = new Map<string, T>()

  async findById(id: string): Promise<T | null> {
    const record = this.records.get(id)
    return record ? clone(record) : null
  }

  async findOne(where: Partial<T>): Promise<T | null> {
    for (const record of this.records.values()) {
      if (matches(record, where)) return clone(record)
    }
    return null
  }

  async findMany(where?: Partial<T>, query: RepositoryQuery = {}): Promise<T[]> {
    let items = [...this.records.values()].filter(record => matches(record, where))
    if (query.orderBy) {
      const direction = query.order === "desc" ? -1 : 1
      items = items.sort((left, right) => direction * compareRecords(left, right, query.orderBy))
    }
    const offset = Math.max(0, query.offset ?? 0)
    const limit = query.limit === undefined ? items.length : Math.max(0, query.limit)
    return items.slice(offset, offset + limit).map(clone)
  }

  async count(where?: Partial<T>): Promise<number> {
    return [...this.records.values()].filter(record => matches(record, where)).length
  }

  async create(data: Data<T>): Promise<T> {
    const now = new Date().toISOString()
    const record = {
      ...clone(data),
      id: data.id ?? crypto.randomUUID(),
      createdAt: data.createdAt ?? now,
      updatedAt: data.updatedAt ?? now,
    } as T
    this.records.set(record.id, record)
    return clone(record)
  }

  async update(id: string, patch: Partial<T>): Promise<T | null> {
    const current = this.records.get(id)
    if (!current) return null
    const next = {
      ...current,
      ...clone(patch),
      id,
      createdAt: current.createdAt,
      updatedAt: new Date().toISOString(),
    } as T
    this.records.set(id, next)
    return clone(next)
  }

  async delete(id: string): Promise<boolean> {
    return this.records.delete(id)
  }

  async clear(): Promise<void> {
    this.records.clear()
  }

  snapshot(): Map<string, T> {
    return new Map([...this.records].map(([id, record]) => [id, clone(record)]))
  }

  restore(snapshot: Map<string, T>): void {
    this.records.clear()
    for (const [id, record] of snapshot) this.records.set(id, clone(record))
  }
}

/**
 * Dependency-free adapter used for tests, examples and local development.
 * Every generated ORM adapter must satisfy the exact same CRUD contract.
 */
export class MemoryAiAdapter implements AiAdapter {
  readonly name = "memory"
  readonly capabilities: CapabilityId[] = [
    "foundation", "providers", "models", "routing", "streaming", "prompts", "tools",
    "guardrails", "usage", "cache", "evals", "experiments", "multimodal", "batches",
    "governance", "compat", "prompt-ops", "cost-ops",
  ]

  readonly providers = new MemoryRepository<Provider>()
  readonly providerHealth = new MemoryRepository<ProviderHealth>()
  readonly models = new MemoryRepository<Model>()
  readonly aliases = new MemoryRepository<ModelAlias>()
  readonly priceBooks = new MemoryRepository<PriceBook>()
  readonly routePolicies = new MemoryRepository<RoutePolicy>()
  readonly routeDecisions = new MemoryRepository<RouteDecision>()
  readonly requests = new MemoryRepository<AiRequest>()
  readonly streamSessions = new MemoryRepository<StreamSession>()
  readonly secretRefs = new MemoryRepository<SecretRef>()
  readonly promptTemplates = new MemoryRepository<PromptTemplate>()
  readonly promptVersions = new MemoryRepository<PromptVersion>()
  readonly completions = new MemoryRepository<Completion>()
  readonly toolDefinitions = new MemoryRepository<ToolDefinition>()
  readonly toolCalls = new MemoryRepository<ToolCall>()
  readonly usageRecords = new MemoryRepository<UsageRecord>()
  readonly reservations = new MemoryRepository<BudgetReservation>()
  readonly quotas = new MemoryRepository<Quota>()
  readonly guardrailPolicies = new MemoryRepository<GuardrailPolicy>()
  readonly guardrailDecisions = new MemoryRepository<GuardrailDecision>()
  readonly cacheEntries = new MemoryRepository<CacheEntry>()
  readonly evalDatasets = new MemoryRepository<EvalDataset>()
  readonly evalRuns = new MemoryRepository<EvalRun>()
  readonly experiments = new MemoryRepository<Experiment>()
  readonly feedback = new MemoryRepository<Feedback>()
  readonly auditRecords = new MemoryRepository<AuditRecord>()
  readonly mediaAssets = new MemoryRepository<MediaAsset>()
  readonly batchJobs = new MemoryRepository<BatchJob>()
  readonly webhooks = new MemoryRepository<WebhookSubscription>()
  readonly idempotencyRecords = new MemoryRepository<IdempotencyRecord>()
  readonly killSwitches = new MemoryRepository<KillSwitch>()

  private transactionLock: Promise<void> = Promise.resolve()

  async transaction<T>(work: () => Promise<T>): Promise<T> {
    const repos = Object.values(this).filter((value): value is MemoryRepository<any> => value instanceof MemoryRepository)
    const previous = this.transactionLock
    let release!: () => void
    this.transactionLock = new Promise<void>(resolve => { release = resolve })
    await previous
    const snapshots = repos.map(repository => repository.snapshot())
    try {
      return await work()
    } catch (error) {
      repos.forEach((repository, index) => repository.restore(snapshots[index]))
      throw error
    } finally {
      release()
    }
  }

  async clear(): Promise<void> {
    for (const value of Object.values(this)) {
      if (value instanceof MemoryRepository) await value.clear()
    }
  }
}

export type {Data as MemoryData}
