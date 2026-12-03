import {defineEvent, t} from "raiton/contracts"
import {EventBus} from "raiton/core"

const envelope = {
  eventId: t.string(),
  occurredAt: t.string(),
  tenantId: t.optional(t.string()),
  actorId: t.optional(t.string()),
  correlationId: t.optional(t.string()),
}

export const AiStarted = defineEvent({
  name: "ai.started",
  version: 1,
  payload: t.object({...envelope, capabilities: t.array(t.string()), adapter: t.string(), contractVersion: t.string()}),
})

export const AiProviderHealthChanged = defineEvent({
  name: "ai.provider.health.changed",
  version: 1,
  payload: t.object({...envelope, provider: t.string(), status: t.string(), latencyMs: t.optional(t.number())}),
})

export const AiChatCompleted = defineEvent({
  name: "ai.chat.completed",
  version: 1,
  payload: t.object({
    ...envelope,
    requestId: t.string(),
    provider: t.string(),
    model: t.string(),
    amount: t.number(),
    currency: t.string(),
    promptVersion: t.optional(t.string()),
  }),
})

export const AiChatFailed = defineEvent({
  name: "ai.chat.failed",
  version: 1,
  payload: t.object({...envelope, requestId: t.string(), code: t.string(), provider: t.optional(t.string())}),
})

export const AiRouteDecided = defineEvent({
  name: "ai.route.decided",
  version: 1,
  payload: t.object({
    ...envelope,
    requestId: t.string(),
    capability: t.string(),
    selected: t.string(),
    provider: t.string(),
    estimatedCost: t.number(),
    fallback: t.array(t.string()),
  }),
})

export const AiRouteDegraded = defineEvent({
  name: "ai.route.degraded",
  version: 1,
  payload: t.object({...envelope, requestId: t.string(), from: t.string(), to: t.string(), reason: t.optional(t.string())}),
})

export const AiPromptPublished = defineEvent({
  name: "ai.prompt.published",
  version: 1,
  payload: t.object({...envelope, prompt: t.string(), version: t.number(), hash: t.string(), signature: t.string()}),
})

export const AiPromptActivated = defineEvent({
  name: "ai.prompt.activated",
  version: 1,
  payload: t.object({...envelope, prompt: t.string(), version: t.number()}),
})

export const AiGuardrailTriggered = defineEvent({
  name: "ai.guardrail.triggered",
  version: 1,
  payload: t.object({...envelope, requestId: t.string(), rule: t.string(), action: t.string(), allowed: t.boolean(), stage: t.string()}),
})

export const AiCacheHit = defineEvent({
  name: "ai.cache.hit",
  version: 1,
  payload: t.object({...envelope, requestId: t.string(), model: t.string(), avoidedCost: t.number()}),
})

export const AiUsageRecorded = defineEvent({
  name: "ai.usage.recorded",
  version: 1,
  payload: t.object({...envelope, requestId: t.string(), model: t.string(), provider: t.string(), amount: t.number(), currency: t.string()}),
})

export const AiQuotaExceeded = defineEvent({
  name: "ai.quota.exceeded",
  version: 1,
  payload: t.object({...envelope, dimension: t.string(), limit: t.number(), used: t.number()}),
})

export const AiEvalCompleted = defineEvent({
  name: "ai.eval.completed",
  version: 1,
  payload: t.object({...envelope, runId: t.string(), dataset: t.string(), status: t.string(), exitCode: t.number()}),
})

export const AiExperimentStopped = defineEvent({
  name: "ai.experiment.stopped",
  version: 1,
  payload: t.object({...envelope, experiment: t.string(), reason: t.string()}),
})

export const AiBatchCompleted = defineEvent({
  name: "ai.batch.completed",
  version: 1,
  payload: t.object({...envelope, batchId: t.string(), status: t.string(), succeeded: t.number(), failed: t.number()}),
})

export const AiKillSwitchActivated = defineEvent({
  name: "ai.kill-switch.activated",
  version: 1,
  payload: t.object({...envelope, scope: t.string(), target: t.optional(t.string()), reason: t.optional(t.string())}),
})

export const AI_EVENTS = {
  AiStarted,
  AiProviderHealthChanged,
  AiChatCompleted,
  AiChatFailed,
  AiRouteDecided,
  AiRouteDegraded,
  AiPromptPublished,
  AiPromptActivated,
  AiGuardrailTriggered,
  AiCacheHit,
  AiUsageRecorded,
  AiQuotaExceeded,
  AiEvalCompleted,
  AiExperimentStopped,
  AiBatchCompleted,
  AiKillSwitchActivated,
}

export interface PublishMetadata {
  tenantId?: string | null
  actorId?: string | null
  correlationId?: string | null
}

/**
 * Thin facade over the Raiton EventBus. It never owns a second bus and never
 * places a secret in an event payload.
 */
export class AiEventPublisher {
  public readonly failures: Array<{event: string; message: string}> = []

  async publish(event: {name: string; version: number}, payload: Record<string, unknown>, metadata: PublishMetadata = {}): Promise<boolean> {
    try {
      await EventBus.current.publish(event as any, {
        eventId: crypto.randomUUID(),
        occurredAt: new Date().toISOString(),
        ...(metadata.tenantId ? {tenantId: metadata.tenantId} : {}),
        ...(metadata.actorId ? {actorId: metadata.actorId} : {}),
        ...(metadata.correlationId ? {correlationId: metadata.correlationId} : {}),
        ...payload,
      } as any, metadata.correlationId ? {correlationId: metadata.correlationId} : {})
      return true
    } catch (error: any) {
      this.failures.push({event: `${event.name}@${event.version}`, message: String(error?.message ?? error)})
      return false
    }
  }
}
