import type {AiAdapter, AiContext, AiModuleConfig, CacheEntry, Model } from "./types.ts"
import {AiError, AI_ERRORS} from "./errors.ts"
import {hashJson, randomId} from "./utils/crypto.ts"

export interface CacheKeyInput {
  tenantId?: string | null
  principalScope?: string | null
  provider: string
  model: string
  promptVersion?: string | null
  policyVersion?: number | null
  locale?: string
  parameters: Record<string, unknown>
  tools?: Array<{name: string; inputSchema: Record<string, unknown>}>
  input: string
}

export interface CacheLookup {
  hit: boolean
  bypassed: boolean
  entry?: CacheEntry
  similarity?: number
}

export interface CacheStats {
  hits: number
  misses: number
  bypasses: number
  semanticHits: number
  entries: number
  evictions: number
}

function cosine(left: number[], right: number[]): number {
  if (left.length !== right.length || left.length === 0) return 0
  let dot = 0
  let leftNorm = 0
  let rightNorm = 0
  for (let index = 0; index < left.length; index += 1) {
    dot += left[index] * right[index]
    leftNorm += left[index] ** 2
    rightNorm += right[index] ** 2
  }
  if (!leftNorm || !rightNorm) return 0
  return dot / Math.sqrt(leftNorm * rightNorm)
}

export class CacheService {
  private readonly inFlight = new Map<string, Promise<unknown>>()
  private stats: CacheStats = {hits: 0, misses: 0, bypasses: 0, semanticHits: 0, entries: 0, evictions: 0}
  private embedder?: (text: string) => Promise<number[]>

  constructor(
    private readonly adapter: AiAdapter,
    private readonly config: AiModuleConfig,
  ) {}

  setEmbedder(embedder: (text: string) => Promise<number[]>): void {
    this.embedder = embedder
  }

  /** Canonical key: every dimension that changes the result is included. */
  key(input: CacheKeyInput): string {
    return hashJson({
      v: 1,
      tenant: input.tenantId ?? "public",
      principalScope: input.principalScope ?? "global",
      provider: input.provider,
      model: input.model,
      promptVersion: input.promptVersion ?? null,
      policyVersion: input.policyVersion ?? null,
      locale: input.locale ?? "fr",
      parameters: input.parameters,
      tools: input.tools ?? [],
      input: input.input,
    })
  }

  private async prune(): Promise<void> {
    const entries = await this.adapter.cacheEntries.findMany({}, {orderBy: "createdAt"})
    const now = Date.now()
    for (const entry of entries) {
      if (Date.parse(entry.expiresAt) <= now) {
        await this.adapter.cacheEntries.delete(entry.id)
        this.stats.evictions += 1
      }
    }
    const remaining = await this.adapter.cacheEntries.count()
    if (remaining > this.config.cache.maxEntries) {
      const ordered = await this.adapter.cacheEntries.findMany({}, {orderBy: "createdAt"})
      const excess = remaining - this.config.cache.maxEntries
      for (const entry of ordered.slice(0, excess)) {
        await this.adapter.cacheEntries.delete(entry.id)
        this.stats.evictions += 1
      }
    }
  }

  async get(key: string, input: {tenantId?: string | null; principalScope?: string | null; text?: string; model?: Model}): Promise<CacheLookup> {
    const entry = await this.adapter.cacheEntries.findOne({key})
    if (!entry) {
      this.stats.misses += 1
      return {hit: false, bypassed: false}
    }
    if ((entry.tenantId ?? null) !== (input.tenantId ?? null)) {
      throw new AiError(AI_ERRORS.CACHE_TENANT_MISMATCH, {entryTenant: entry.tenantId, requestTenant: input.tenantId ?? null})
    }
    if ((entry.principalScope ?? null) !== (input.principalScope ?? null) && entry.principalScope !== null) {
      throw new AiError(AI_ERRORS.CACHE_TENANT_MISMATCH, {entryScope: entry.principalScope, requestScope: input.principalScope ?? null})
    }
    if (Date.parse(entry.expiresAt) <= Date.now()) {
      await this.adapter.cacheEntries.delete(entry.id)
      this.stats.misses += 1
      return {hit: false, bypassed: false}
    }
    this.stats.hits += 1
    await this.adapter.cacheEntries.update(entry.id, {hits: entry.hits + 1, lastHitAt: new Date().toISOString()})
    return {hit: true, bypassed: false, entry}
  }

  async semanticGet(input: {
    tenantId?: string | null
    principalScope?: string | null
    text: string
    key: string
    model?: string
    promptVersion?: string | null
    policyVersion?: number | null
  }): Promise<CacheLookup> {
    if (!this.config.cache.semantic || !this.embedder) return {hit: false, bypassed: true}
    const vector = await this.embedder(input.text)
    const candidates = (await this.adapter.cacheEntries.findMany({tenantId: input.tenantId ?? null}))
      .filter(entry => entry.vector && Date.parse(entry.expiresAt) > Date.now())
      // A semantic hit must never cross the principal, model, prompt or policy boundary.
      .filter(entry => (entry.principalScope ?? null) === (input.principalScope ?? null))
      .filter(entry => !input.model || entry.model === input.model)
      .filter(entry => input.promptVersion === undefined || entry.promptVersion === input.promptVersion)
      .filter(entry => input.policyVersion === undefined || entry.policyVersion === input.policyVersion)
    let best: {entry: CacheEntry; similarity: number} | null = null
    for (const entry of candidates) {
      const similarity = cosine(vector, entry.vector!)
      if (similarity >= this.config.cache.semanticThreshold && (!best || similarity > best.similarity)) {
        best = {entry, similarity}
      }
    }
    if (!best) {
      this.stats.misses += 1
      return {hit: false, bypassed: false}
    }
    if ((best.entry.tenantId ?? null) !== (input.tenantId ?? null)) {
      throw new AiError(AI_ERRORS.CACHE_TENANT_MISMATCH, {})
    }
    this.stats.hits += 1
    this.stats.semanticHits += 1
    await this.adapter.cacheEntries.update(best.entry.id, {hits: best.entry.hits + 1, lastHitAt: new Date().toISOString()})
    return {hit: true, bypassed: false, entry: best.entry, similarity: best.similarity}
  }

  async set(input: {
    key: string
    tenantId?: string | null
    principalScope?: string | null
    provider: string
    model: string
    promptVersion?: string | null
    policyVersion?: number | null
    text?: string
    payload: Record<string, unknown>
  }): Promise<CacheEntry> {
    const now = Date.now()
    const vector = this.config.cache.semantic && this.embedder && input.text
      ? await this.embedder(input.text)
      : null
    const existing = await this.adapter.cacheEntries.findOne({key: input.key})
    const data = {
      key: input.key,
      tenantId: input.tenantId ?? null,
      principalScope: input.principalScope ?? null,
      model: input.model,
      promptVersion: input.promptVersion ?? null,
      policyVersion: input.policyVersion ?? null,
      fingerprint: hashJson(input.payload),
      provenance: "provider" as const,
      inputHash: input.text ? hashJson(input.text) : null,
      vector,
      payload: input.payload,
      expiresAt: new Date(now + this.config.cache.ttlSeconds * 1000).toISOString(),
      hits: 0,
      lastHitAt: null,
    }
    const entry = existing
      ? (await this.adapter.cacheEntries.update(existing.id, data))!
      : await this.adapter.cacheEntries.create(data)
    await this.prune()
    return entry
  }

  async invalidate(options: {tenantId?: string | null; model?: string; promptVersion?: string; policyVersion?: number}): Promise<number> {
    const entries = await this.adapter.cacheEntries.findMany()
    let removed = 0
    for (const entry of entries) {
      if (options.tenantId !== undefined && entry.tenantId !== options.tenantId) continue
      if (options.model && entry.model !== options.model) continue
      if (options.promptVersion && entry.promptVersion !== options.promptVersion) continue
      if (options.policyVersion !== undefined && entry.policyVersion !== options.policyVersion) continue
      await this.adapter.cacheEntries.delete(entry.id)
      removed += 1
    }
    return removed
  }

  async purgeTenant(tenantId: string): Promise<number> {
    return this.invalidate({tenantId})
  }

  /** Remove expired entries and enforce the bound; never purge live entries. */
  async pruneExpired(): Promise<number> {
    const before = await this.adapter.cacheEntries.count()
    await this.prune()
    return before - await this.adapter.cacheEntries.count()
  }

  async verify(entry: CacheEntry): Promise<boolean> {
    if (entry.fingerprint !== hashJson(entry.payload)) {
      await this.adapter.cacheEntries.delete(entry.id)
      throw new AiError(AI_ERRORS.CACHE_CORRUPTED, {key: entry.key})
    }
    return true
  }

  /** Single-flight anti-stampede: one producer per canonical key. */
  async singleFlight<T>(key: string, produce: () => Promise<T>): Promise<T> {
    const existing = this.inFlight.get(key) as Promise<T> | undefined
    if (existing) return existing
    const promise = produce().finally(() => this.inFlight.delete(key))
    this.inFlight.set(key, promise)
    return promise
  }

  bypass(): CacheLookup {
    this.stats.bypasses += 1
    return {hit: false, bypassed: true}
  }

  async statsSnapshot(): Promise<CacheStats> {
    return {...this.stats, entries: await this.adapter.cacheEntries.count()}
  }

  entryId(): string {
    return randomId("cache")
  }
}
