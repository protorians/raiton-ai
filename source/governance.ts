import type {
  AiAdapter,
  AiContext,
  AiModuleConfig,
  AuditRecord,
  CapabilityKind,
  KillSwitch,
  SecretRef,
} from "./types.ts"
import {AiError, AI_ERRORS} from "./errors.ts"
import {hashJson} from "./utils/crypto.ts"
import {assertSafeEgressUrl} from "./config.ts"

export interface SecretResolver {
  resolve(ref: string): Promise<string | null>
  rotate?(ref: string): Promise<void>
}

export class LocalSecretResolver implements SecretResolver {
  private readonly values = new Map<string, string>()

  set(ref: string, value: string): void {
    this.values.set(ref, value)
  }

  revoke(ref: string): void {
    this.values.delete(ref)
  }

  async resolve(ref: string): Promise<string | null> {
    return this.values.get(ref) ?? process.env[ref] ?? null
  }
}

export interface GovernanceCheckInput {
  provider: string
  providerKind: string
  baseUrl?: string
  residency?: string
  capability: CapabilityKind
  context?: AiContext
}

export class GovernanceService {
  constructor(
    private readonly adapter: AiAdapter,
    private readonly config: AiModuleConfig,
    private readonly secrets: SecretResolver = new LocalSecretResolver(),
  ) {}

  async assertAllowed(input: GovernanceCheckInput): Promise<void> {
    const ctx = input.context ?? {}
    if (this.config.mode === "multi" && !ctx.tenantId) {
      throw new AiError(AI_ERRORS.TENANT_INVALID, {hint: "Le tenant est requis en mode multi."})
    }
    const switches = await this.adapter.killSwitches.findMany({active: true})
    for (const killSwitch of switches) {
      if (this.matchesKillSwitch(killSwitch, input)) {
        throw new AiError(AI_ERRORS.KILL_SWITCH_ACTIVE, {scope: killSwitch.scope, target: killSwitch.target, reason: killSwitch.reason})
      }
    }
    const residency = this.config.governance.residency
    if (residency.length && input.residency && !residency.includes(input.residency)) {
      throw new AiError(AI_ERRORS.RESIDENCY_POLICY_BLOCKED, {provider: input.provider, residency: input.residency, allowed: residency})
    }
    const allowlist = this.config.governance.allowlist
    if (allowlist.length && input.baseUrl) {
      const host = new URL(input.baseUrl).hostname
      if (!allowlist.some(allowed => host === allowed || host.endsWith(`.${allowed}`))) {
        throw new AiError(AI_ERRORS.RESIDENCY_BLOCKED, {provider: input.provider, host})
      }
    }
    if (input.baseUrl) {
      assertSafeEgressUrl(input.baseUrl, this.config.governance.allowlist.length > 0 && !this.config.governance.blockPrivateNetwork)
    }
    const byok = ctx.byokSecretRef
    if (byok) {
      const ref = await this.adapter.secretRefs.findOne({name: byok})
      if (!ref || ref.status === "revoked") {
        throw new AiError(AI_ERRORS.BYOK_REVOKED, {reference: byok})
      }
    } else if (this.config.governance.byok && ctx.tenantId) {
      // BYOK tenants may not silently fall back to the platform key.
      const refs = await this.adapter.secretRefs.findMany({tenantId: ctx.tenantId, byok: true})
      if (refs.length === 0) throw new AiError(AI_ERRORS.BYOK_REVOKED, {tenantId: ctx.tenantId, reason: "no-byok-key"})
    }
  }

  private matchesKillSwitch(killSwitch: KillSwitch, input: GovernanceCheckInput): boolean {
    if (killSwitch.scope === "global") return true
    if (killSwitch.scope === "provider") return killSwitch.target === input.provider
    if (killSwitch.scope === "tenant") return killSwitch.target === input.context?.tenantId
    if (killSwitch.scope === "capability") return killSwitch.target === input.capability
    return false
  }

  async activateKillSwitch(input: {scope: KillSwitch["scope"]; target?: string; reason?: string; actorId?: string}): Promise<KillSwitch> {
    const existing = await this.adapter.killSwitches.findOne({scope: input.scope, target: input.target ?? null})
    const data = {
      scope: input.scope,
      target: input.target ?? null,
      active: true,
      reason: input.reason ?? null,
      activatedBy: input.actorId ?? "system",
    }
    const record = existing
      ? (await this.adapter.killSwitches.update(existing.id, data))!
      : await this.adapter.killSwitches.create(data)
    await this.audit({
      type: "governance.kill-switch.activated",
      actorId: input.actorId ?? "system",
      decision: "activated",
      resource: `${input.scope}:${input.target ?? "*"}`,
      metadata: {reason: input.reason},
    })
    return record
  }

  async deactivateKillSwitch(id: string, actorId = "system"): Promise<KillSwitch> {
    const updated = await this.adapter.killSwitches.update(id, {active: false})
    if (!updated) throw new AiError(AI_ERRORS.CONFIG_INVALID, {field: "killSwitch", id})
    await this.audit({type: "governance.kill-switch.deactivated", actorId, decision: "deactivated", resource: id})
    return updated
  }

  async audit(input: {
    type: string
    actorId?: string
    tenantId?: string | null
    resource?: string
    decision: string
    correlationId?: string | null
    before?: unknown
    after?: unknown
    metadata?: Record<string, unknown>
  }): Promise<AuditRecord> {
    return this.adapter.auditRecords.create({
      type: input.type,
      actorId: input.actorId ?? null,
      tenantId: input.tenantId ?? null,
      resource: input.resource ?? null,
      decision: input.decision,
      correlationId: input.correlationId ?? null,
      beforeHash: input.before !== undefined ? hashJson(input.before) : null,
      afterHash: input.after !== undefined ? hashJson(input.after) : null,
      occurredAt: new Date().toISOString(),
      metadata: input.metadata ?? {},
    })
  }

  async listAudit(limit = 100): Promise<AuditRecord[]> {
    return this.adapter.auditRecords.findMany({}, {orderBy: "createdAt", order: "desc", limit})
  }

  async registerSecret(input: {name: string; provider: string; tenantId?: string; env?: string; byok?: boolean; value?: string}): Promise<SecretRef> {
    if (input.value && this.secrets instanceof LocalSecretResolver) this.secrets.set(input.name, input.value)
    const existing = await this.adapter.secretRefs.findOne({name: input.name})
    const data = {
      name: input.name,
      provider: input.provider,
      tenantId: input.tenantId ?? null,
      env: input.env ?? null,
      version: (existing?.version ?? 0) + 1,
      status: "active" as const,
      byok: input.byok ?? false,
    }
    return existing
      ? (await this.adapter.secretRefs.update(existing.id, data))!
      : this.adapter.secretRefs.create(data)
  }

  async revokeSecret(name: string): Promise<void> {
    const ref = await this.adapter.secretRefs.findOne({name})
    if (!ref) throw new AiError(AI_ERRORS.SECRET_MISSING, {reference: name})
    await this.adapter.secretRefs.update(ref.id, {status: "revoked"})
    if (this.secrets instanceof LocalSecretResolver) this.secrets.revoke(name)
    await this.audit({type: "governance.secret.revoked", decision: "revoked", resource: name})
  }

  async resolveSecret(name: string): Promise<string | null> {
    const ref = await this.adapter.secretRefs.findOne({name})
    if (ref?.status === "revoked") throw new AiError(AI_ERRORS.BYOK_REVOKED, {reference: name})
    return this.secrets.resolve(ref?.env ?? name)
  }

  /** DSR export: metadata only, raw content is never returned unless capturable. */
  async exportSubject(ctx: AiContext): Promise<{records: Record<string, unknown>; fingerprint: string}> {
    const [requests, usage, feedback] = await Promise.all([
      this.adapter.requests.findMany({tenantId: ctx.tenantId ?? null}),
      this.adapter.usageRecords.findMany({tenantId: ctx.tenantId ?? null}),
      this.adapter.feedback.findMany({tenantId: ctx.tenantId ?? null}),
    ])
    const records = {
      tenantId: ctx.tenantId ?? null,
      principalId: ctx.principalId ?? null,
      requests: requests.map(request => ({
        id: request.id,
        capability: request.capability,
        model: request.model,
        provider: request.provider,
        status: request.status,
        createdAt: request.createdAt,
      })),
      usage: usage.map(record => ({
        id: record.id,
        model: record.model,
        provider: record.provider,
        inputTokens: record.inputTokens,
        outputTokens: record.outputTokens,
        amount: record.amount,
        currency: record.currency,
        createdAt: record.createdAt,
      })),
      feedback: feedback.map(entry => ({id: entry.id, requestId: entry.requestId, rating: entry.rating, createdAt: entry.createdAt})),
    }
    return {records, fingerprint: hashJson(records)}
  }

  async eraseSubject(ctx: AiContext): Promise<{deleted: Record<string, number>; fingerprint: string}> {
    const deleted: Record<string, number> = {}
    const purge = async <T extends {id: string}>(name: string, items: T[], remove: (id: string) => Promise<boolean>) => {
      let count = 0
      for (const item of items) if (await remove(item.id)) count += 1
      deleted[name] = count
    }
    const tenantMatch = (item: any) => item.tenantId === (ctx.tenantId ?? null)
    await purge("requests", (await this.adapter.requests.findMany()).filter(tenantMatch), id => this.adapter.requests.delete(id))
    await purge("usage", (await this.adapter.usageRecords.findMany()).filter(tenantMatch), id => this.adapter.usageRecords.delete(id))
    await purge("feedback", (await this.adapter.feedback.findMany()).filter(tenantMatch), id => this.adapter.feedback.delete(id))
    await purge("cacheEntries", (await this.adapter.cacheEntries.findMany()).filter(tenantMatch), id => this.adapter.cacheEntries.delete(id))
    await purge("completions", (await this.adapter.completions.findMany()).filter(tenantMatch), id => this.adapter.completions.delete(id))
    const fingerprint = hashJson({tenantId: ctx.tenantId ?? null, deleted})
    await this.audit({type: "governance.dsr.erased", tenantId: ctx.tenantId, decision: "erased", metadata: deleted})
    return {deleted, fingerprint}
  }

  /** Purge aged metadata and (when enabled) expired raw captures. */
  async purgeRetention(): Promise<{purged: Record<string, number>}> {
    const now = Date.now()
    const purged: Record<string, number> = {}
    const purgeOlderThan = async <T extends {id: string; createdAt: string}>(name: string, items: T[], days: number, remove: (id: string) => Promise<boolean>) => {
      let count = 0
      for (const item of items) {
        if (now - Date.parse(item.createdAt) > days * 86_400_000) {
          if (await remove(item.id)) count += 1
        }
      }
      purged[name] = count
    }
    await purgeOlderThan("requests", await this.adapter.requests.findMany(), this.config.governance.retentionDays, id => this.adapter.requests.delete(id))
    await purgeOlderThan("streamSessions", await this.adapter.streamSessions.findMany(), this.config.governance.retentionDays, id => this.adapter.streamSessions.delete(id))
    if (this.config.guardrails.captureRawContent && this.config.governance.rawRetentionDays > 0) {
      await purgeOlderThan("completions", await this.adapter.completions.findMany(), this.config.governance.rawRetentionDays, id => this.adapter.completions.delete(id))
    }
    return {purged}
  }
}
