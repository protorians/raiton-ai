import "reflect-metadata"
import {Every, Hookable, Scheduler} from "raiton/framework"
import {Processor, QUEUE_PROCESSOR_METADATA} from "raiton/queues"
import type {ProcessorMetadataInterface} from "raiton/types"
import {AiRuntime} from "./kernel.ts"

/** Raiton 6.20 applies @Process on the prototype; this helper is safe for both. */
function Process(name: string) {
  return (target: any, propertyKey: string): void => {
    const construct = target.constructor
    let metadata = Reflect.getMetadata(QUEUE_PROCESSOR_METADATA, construct) as ProcessorMetadataInterface | undefined
    if (!metadata) {
      metadata = {name: construct.name, queue: "default", processes: [], events: []}
      Reflect.defineMetadata(QUEUE_PROCESSOR_METADATA, metadata, construct)
      Reflect.defineMetadata(QUEUE_PROCESSOR_METADATA, metadata, target)
    }
    metadata.processes.push({name, propertyKey, options: {}})
  }
}

@Hookable()
@Scheduler({name: "raiton-ai-maintenance"})
export class AiMaintenanceScheduler {
  @Every("15m", {name: "ai:reservations"})
  async expireReservations(): Promise<void> {
    const ai = AiRuntime.current
    if (!ai || !ai.config.capabilities.includes("usage")) return
    const now = Date.now()
    const expired = (await ai.adapter.reservations.findMany({status: "reserved"}))
      .filter(reservation => Date.parse(reservation.expiresAt) <= now)
    // Expiring a reservation must return its quota units, not leak them.
    await ai.usage.refund(expired, "expired")
  }

  @Every("1h", {name: "ai:retention"})
  async purgeRetention(): Promise<void> {
    const ai = AiRuntime.current
    if (!ai || !ai.config.capabilities.includes("governance")) return
    await ai.governance.purgeRetention()
  }

  @Every("1h", {name: "ai:streams"})
  async expireStreams(): Promise<void> {
    const ai = AiRuntime.current
    if (!ai || !ai.config.capabilities.includes("streaming")) return
    const now = Date.now()
    for (const session of await ai.adapter.streamSessions.findMany({state: "open"})) {
      if (Date.parse(session.expiresAt) <= now) {
        await ai.adapter.streamSessions.update(session.id, {state: "closed", partial: true})
      }
    }
  }

  @Every("1h", {name: "ai:cache"})
  async pruneCache(): Promise<void> {
    const ai = AiRuntime.current
    if (!ai || !ai.config.capabilities.includes("cache") || !ai.config.cache.enabled) return
    await ai.cache.pruneExpired()
  }
}

@Hookable()
@Processor("ai-batches", {concurrency: 2, timeoutMs: 120_000})
export class AiBatchProcessor {
  @Process("batch-run")
  async run(job: any): Promise<void> {
    const ai = AiRuntime.require()
    if (!ai.config.capabilities.includes("batches")) return
    await ai.batches.process(job.data.jobId)
  }

  @Process("eval-run")
  async evaluate(job: any): Promise<void> {
    const ai = AiRuntime.require()
    if (!ai.config.capabilities.includes("evals")) return
    await ai.evals.run(job.data.dataset, job.data.options ?? {})
  }
}

export {Process}
