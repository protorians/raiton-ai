import type {
  AiAdapter,
  AiContext,
  AiModuleConfig,
  BudgetReservation,
  CapabilityKind,
  Page,
  Quota,
  UsageRecord,
} from "./types.ts"
import {AiError, AI_ERRORS} from "./errors.ts"
import {ModelCatalog} from "./catalog.ts"
import {hashJson, randomId} from "./utils/crypto.ts"
import {roundAmount} from "./utils/tokens.ts"

export interface UsageAttribution {
  requestId: string
  tenantId?: string | null
  principalId?: string | null
  organizationId?: string | null
  keyId?: string | null
  provider: string
  model: string
  capability: CapabilityKind
  promptVersion?: string | null
  inputTokens: number
  outputTokens: number
  cacheReadTokens?: number
  cacheWriteTokens?: number
  reasoningTokens?: number
  units?: number
  latencyMs: number
  status: UsageRecord["status"]
  amount: number
  currency: string
  priceFingerprint: string
  avoidedCost?: number
}

const WINDOW_MS: Record<Quota["window"], number> = {
  minute: 60_000,
  hour: 3_600_000,
  day: 86_400_000,
  month: 30 * 86_400_000,
  total: Number.MAX_SAFE_INTEGER,
}

export interface QuotaCheck {
  allowed: boolean
  dimension: Quota["dimension"]
  limit: number
  used: number
  quotaId?: string
  retryAfterSeconds?: number
}

export class UsageService {
  constructor(
    private readonly adapter: AiAdapter,
    private readonly catalog: ModelCatalog,
    private readonly config: AiModuleConfig,
  ) {}

  private matchesContext(quota: Quota, ctx: AiContext): boolean {
    if (quota.tenantId && quota.tenantId !== ctx.tenantId) return false
    if (quota.principalId && quota.principalId !== ctx.principalId) return false
    if (quota.keyId && quota.keyId !== ctx.keyId) return false
    return true
  }

  private async refreshWindow(quota: Quota): Promise<Quota> {
    if (quota.window === "total") return quota
    const elapsed = Date.now() - Date.parse(quota.windowStart)
    if (elapsed < WINDOW_MS[quota.window]) return quota
    const updated = await this.adapter.quotas.update(quota.id, {used: 0, windowStart: new Date().toISOString()})
    return updated ?? quota
  }

  async defineQuota(input: Omit<Quota, "id" | "createdAt" | "updatedAt" | "used"> & {used?: number}): Promise<Quota> {
    const existing = await this.adapter.quotas.findOne({
      tenantId: input.tenantId ?? null,
      principalId: input.principalId ?? null,
      keyId: input.keyId ?? null,
      dimension: input.dimension,
      window: input.window,
    })
    if (existing) return (await this.adapter.quotas.update(existing.id, input))!
    return this.adapter.quotas.create({...input, used: input.used ?? 0})
  }

  async listQuotas(ctx: AiContext = {}): Promise<Quota[]> {
    const quotas = await this.adapter.quotas.findMany()
    return quotas.filter(quota => this.matchesContext(quota, ctx))
  }

  async check(ctx: AiContext, amounts: {cost?: number; tokens?: number; requests?: number} = {}): Promise<QuotaCheck> {
    const quotas = (await this.adapter.quotas.findMany()).filter(quota => this.matchesContext(quota, ctx))
    for (const raw of quotas) {
      const quota = await this.refreshWindow(raw)
      const requested = quota.dimension === "cost" ? amounts.cost ?? 0
        : quota.dimension === "tokens" ? amounts.tokens ?? 0
          : amounts.requests ?? 1
      if (requested <= 0) continue
      if (quota.used + requested > quota.limit) {
        const resetAt = Date.parse(quota.windowStart) + WINDOW_MS[quota.window]
        return {
          allowed: false,
          dimension: quota.dimension,
          limit: quota.limit,
          used: quota.used,
          quotaId: quota.id,
          retryAfterSeconds: quota.window === "total" ? undefined : Math.max(1, Math.ceil((resetAt - Date.now()) / 1000)),
        }
      }
    }
    return {allowed: true, dimension: "cost", limit: Infinity, used: 0}
  }

  async assertAllowed(ctx: AiContext, amounts: {cost?: number; tokens?: number; requests?: number} = {}): Promise<void> {
    const result = await this.check(ctx, amounts)
    if (!result.allowed) {
      throw new AiError(AI_ERRORS.QUOTA_EXCEEDED, {
        dimension: result.dimension,
        limit: result.limit,
        used: result.used,
        retryAfterSeconds: result.retryAfterSeconds,
      })
    }
  }

  /**
   * Atomically reserve budget/quota before a billable call. The reservation and
   * quota increment happen in a single adapter transaction: a second replica
   * can never consume the same last unit.
   */
  async reserve(ctx: AiContext, requestId: string, amounts: {cost?: number; tokens?: number}): Promise<BudgetReservation[]> {
    return this.adapter.transaction(async () => {
      const quotas = (await this.adapter.quotas.findMany()).filter(quota => this.matchesContext(quota, ctx))
      const reservations: BudgetReservation[] = []
      for (const raw of quotas) {
        const quota = await this.refreshWindow(raw)
        if (quota.dimension === "cost") {
          const amount = amounts.cost ?? 0
          if (amount <= 0) continue
          if (quota.used + amount > quota.limit) {
            throw new AiError(AI_ERRORS.BUDGET_EXCEEDED, {dimension: "cost", limit: quota.limit, used: quota.used})
          }
          await this.adapter.quotas.update(quota.id, {used: quota.used + amount})
          reservations.push(await this.adapter.reservations.create({
            requestId,
            tenantId: ctx.tenantId ?? null,
            quotaId: quota.id,
            dimension: "cost",
            amount,
            currency: this.config.usage.currency,
            status: "reserved",
            expiresAt: new Date(Date.now() + this.config.usage.reservationTtlSeconds * 1000).toISOString(),
            settledAmount: null,
          }))
        }
        if (quota.dimension === "tokens") {
          const amount = amounts.tokens ?? 0
          if (amount <= 0) continue
          if (quota.used + amount > quota.limit) {
            throw new AiError(AI_ERRORS.QUOTA_EXCEEDED, {dimension: "tokens", limit: quota.limit, used: quota.used})
          }
          await this.adapter.quotas.update(quota.id, {used: quota.used + amount})
          reservations.push(await this.adapter.reservations.create({
            requestId,
            tenantId: ctx.tenantId ?? null,
            quotaId: quota.id,
            dimension: "tokens",
            amount,
            currency: this.config.usage.currency,
            status: "reserved",
            expiresAt: new Date(Date.now() + this.config.usage.reservationTtlSeconds * 1000).toISOString(),
            settledAmount: null,
          }))
        }
      }
      return reservations
    })
  }

  /** Settle reservations: adjust quota usage to the provider-authoritative amount. */
  async settle(reservations: BudgetReservation[], requestId: string, actual: {cost?: number; tokens?: number} = {}): Promise<void> {
    if (reservations.length === 0) return
    await this.adapter.transaction(async () => {
      for (const reservation of reservations) {
        const quota = reservation.quotaId
          ? await this.adapter.quotas.findById(reservation.quotaId)
          : await this.adapter.quotas.findOne({dimension: reservation.dimension, ...(reservation.tenantId ? {tenantId: reservation.tenantId} : {})})
        const actualAmount = reservation.dimension === "cost" ? actual.cost ?? reservation.amount : actual.tokens ?? reservation.amount
        if (quota) {
          const used = Math.max(0, quota.used - reservation.amount + actualAmount)
          await this.adapter.quotas.update(quota.id, {used})
        }
        await this.adapter.reservations.update(reservation.id, {
          status: "settled",
          settledAmount: actualAmount,
        })
      }
    })
  }

  async refund(reservations: BudgetReservation[], status: "refunded" | "expired" = "refunded"): Promise<void> {
    if (reservations.length === 0) return
    await this.adapter.transaction(async () => {
      for (const reservation of reservations) {
        const quota = reservation.quotaId
          ? await this.adapter.quotas.findById(reservation.quotaId)
          : await this.adapter.quotas.findOne({dimension: reservation.dimension})
        if (quota) await this.adapter.quotas.update(quota.id, {used: Math.max(0, quota.used - reservation.amount)})
        await this.adapter.reservations.update(reservation.id, {status, settledAmount: 0})
      }
    })
  }

  /** Append-only usage record. Never mutates a previous record. */
  async record(input: UsageAttribution): Promise<UsageRecord> {
    return this.adapter.usageRecords.create({
      requestId: input.requestId,
      tenantId: input.tenantId ?? null,
      principalId: input.principalId ?? null,
      organizationId: input.organizationId ?? null,
      keyId: input.keyId ?? null,
      provider: input.provider,
      model: input.model,
      capability: input.capability,
      promptVersion: input.promptVersion ?? null,
      inputTokens: input.inputTokens,
      outputTokens: input.outputTokens,
      cacheReadTokens: input.cacheReadTokens ?? 0,
      cacheWriteTokens: input.cacheWriteTokens ?? 0,
      reasoningTokens: input.reasoningTokens ?? 0,
      units: input.units ?? 0,
      latencyMs: input.latencyMs,
      status: input.status,
      priceFingerprint: input.priceFingerprint,
      currency: input.currency,
      amount: roundAmount(input.amount),
      avoidedCost: roundAmount(input.avoidedCost ?? 0),
      reconciled: "pending",
    })
  }

  async reconcile(requestId: string, providerAmount: number, tolerance = this.config.usage.reconciliationTolerance): Promise<"matched" | "mismatch"> {
    const record = await this.adapter.usageRecords.findOne({requestId})
    if (!record) throw new AiError(AI_ERRORS.RECONCILIATION_MISMATCH, {requestId, reason: "missing-usage"})
    const delta = record.amount === 0 ? 0 : Math.abs(record.amount - providerAmount) / record.amount
    const status = delta <= tolerance ? "matched" : "mismatch"
    // Usage records are append-only: the reconciliation proof is an audit
    // record, never a mutation of the original consumption.
    await this.adapter.auditRecords.create({
      type: "ai.usage.reconciled",
      actorId: null,
      tenantId: record.tenantId ?? null,
      resource: requestId,
      decision: status,
      correlationId: requestId,
      beforeHash: null,
      afterHash: null,
      occurredAt: new Date().toISOString(),
      metadata: {local: record.amount, provider: providerAmount, delta, product: record.model},
    })
    if (status === "mismatch") {
      throw new AiError(AI_ERRORS.RECONCILIATION_MISMATCH, {requestId, local: record.amount, provider: providerAmount, delta})
    }
    return status
  }

  async list(filter: {tenantId?: string | null; model?: string; provider?: string; from?: string; to?: string}, limit = 50, offset = 0): Promise<Page<UsageRecord>> {
    const all = await this.adapter.usageRecords.findMany({}, {orderBy: "createdAt", order: "desc"})
    const filtered = all.filter(record => {
      if (filter.tenantId && record.tenantId !== filter.tenantId) return false
      if (filter.model && record.model !== filter.model) return false
      if (filter.provider && record.provider !== filter.provider) return false
      if (filter.from && Date.parse(record.createdAt) < Date.parse(filter.from)) return false
      if (filter.to && Date.parse(record.createdAt) > Date.parse(filter.to)) return false
      return true
    })
    return {items: filtered.slice(offset, offset + limit), total: filtered.length, limit, offset}
  }

  async summary(tenantId?: string | null): Promise<{
    records: number
    inputTokens: number
    outputTokens: number
    cost: number
    currency: string
    avoidedCost: number
    byModel: Record<string, number>
  }> {
    const records = (await this.adapter.usageRecords.findMany()).filter(record => !tenantId || record.tenantId === tenantId)
    return records.reduce((summary, record) => {
      summary.records += 1
      summary.inputTokens += record.inputTokens
      summary.outputTokens += record.outputTokens
      summary.cost += record.amount
      summary.avoidedCost += record.avoidedCost
      summary.currency = record.currency || summary.currency
      summary.byModel[record.model] = (summary.byModel[record.model] ?? 0) + record.amount
      return summary
    }, {records: 0, inputTokens: 0, outputTokens: 0, cost: 0, currency: this.config.usage.currency, avoidedCost: 0, byModel: {} as Record<string, number>})
  }

  async exportChargeback(options: {tenantId?: string | null; from?: string; to?: string; format?: "csv" | "json"} = {}): Promise<{format: string; content: string; fingerprint: string}> {
    const page = await this.list({tenantId: options.tenantId, from: options.from, to: options.to}, 100_000, 0)
    const json = options.format !== "csv"
    const content = json
      ? JSON.stringify(page.items, null, 2)
      : [
        "id,requestId,tenantId,provider,model,capability,inputTokens,outputTokens,currency,amount",
        ...page.items.map(record => [record.id, record.requestId, record.tenantId ?? "", record.provider, record.model, record.capability, record.inputTokens, record.outputTokens, record.currency, record.amount].join(",")),
      ].join("\n")
    return {format: json ? "json" : "csv", content, fingerprint: hashJson(page.items)}
  }

  async forecast(tenantId?: string | null): Promise<{dailyAverage: number; monthlyForecast: number; currency: string; anomaly: boolean}> {
    const records = (await this.adapter.usageRecords.findMany()).filter(record => !tenantId || record.tenantId === tenantId)
    if (records.length === 0) return {dailyAverage: 0, monthlyForecast: 0, currency: this.config.usage.currency, anomaly: false}
    const first = Math.min(...records.map(record => Date.parse(record.createdAt)))
    const days = Math.max(1, (Date.now() - first) / 86_400_000)
    const total = records.reduce((sum, record) => sum + record.amount, 0)
    const dailyAverage = total / days
    const values = records.map(record => record.amount)
    const average = total / records.length
    const anomaly = values.some(value => value > average * 5 && value > 1)
    return {
      dailyAverage: roundAmount(dailyAverage),
      monthlyForecast: roundAmount(dailyAverage * 30),
      currency: records[0].currency,
      anomaly,
    }
  }

  async priceBookFingerprint(): Promise<string> {
    const book = await this.catalog.priceBook()
    return book?.fingerprint ?? hashJson(this.catalog)
  }

  reservationId(): string {
    return randomId("res")
  }
}
