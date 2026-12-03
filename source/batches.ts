import type { AiAdapter, AiContext, BatchJob, ChatInput, ChatResult } from "./types.ts"
import {AiError, AI_ERRORS} from "./errors.ts"

export interface BatchRunner {
  chat(input: ChatInput, ctx?: AiContext): Promise<ChatResult>
}

export interface BatchItemInput {
  customId?: string
  input: Record<string, unknown>
}

export class BatchService {
  constructor(
    private readonly adapter: AiAdapter,
    private readonly runner: BatchRunner,
  ) {}

  async submit(input: {
    name: string
    capability?: BatchJob["capability"]
    model: string
    provider: string
    items: BatchItemInput[]
    idempotencyKey?: string
    expiresAt?: string
    context?: AiContext
  }): Promise<BatchJob> {
    if (input.idempotencyKey) {
      const existing = await this.adapter.batchJobs.findOne({idempotencyKey: input.idempotencyKey})
      if (existing) return existing
    }
    if (input.items.length === 0) throw new AiError(AI_ERRORS.CONFIG_INVALID, {field: "items", hint: "Un lot ne peut pas être vide."})
    return this.adapter.batchJobs.create({
      name: input.name,
      tenantId: input.context?.tenantId ?? null,
      capability: input.capability ?? "chat",
      model: input.model,
      provider: input.provider,
      status: "queued",
      manifest: input.items.map((item, index) => ({
        customId: item.customId ?? `item-${index + 1}`,
        input: item.input,
        status: "pending",
      })),
      idempotencyKey: input.idempotencyKey ?? null,
      usageRecorded: 0,
      expiresAt: input.expiresAt ?? new Date(Date.now() + 7 * 86_400_000).toISOString(),
    })
  }

  async process(jobId: string, options: {maxItems?: number} = {}): Promise<BatchJob> {
    let job = await this.require(jobId)
    if (job.status === "cancelled" || job.status === "expired") return job
    if (Date.parse(job.expiresAt) <= Date.now()) {
      return (await this.adapter.batchJobs.update(job.id, {status: "expired"}))!
    }
    job = (await this.adapter.batchJobs.update(job.id, {status: "running"}))!
    const manifest = [...job.manifest]
    const limit = options.maxItems ?? manifest.length
    let processed = 0
    for (let index = 0; index < manifest.length && processed < limit; index += 1) {
      const item = manifest[index]
      if (item.status === "succeeded") continue
      processed += 1
      try {
        const response = await this.runner.chat({
          provider: job.provider,
          model: job.model,
          messages: [{role: "user", content: String((item.input as any).prompt ?? (item.input as any).input ?? JSON.stringify(item.input))}],
          cache: false,
        }, {tenantId: job.tenantId ?? undefined})
        manifest[index] = {
          ...item,
          status: "succeeded",
          output: {content: response.content, model: response.model, usage: response.usage as any, cost: response.cost},
        }
      } catch (error) {
        const code = error instanceof AiError ? error.code : AI_ERRORS.PROVIDER_BAD_RESPONSE.code
        manifest[index] = {...item, status: "failed", errorCode: code}
      }
      await this.adapter.batchJobs.update(job.id, {manifest})
    }
    const pending = manifest.some(item => item.status === "pending")
    const failed = manifest.some(item => item.status === "failed")
    const status: BatchJob["status"] = pending ? "running" : failed ? "failed" : "completed"
    return (await this.adapter.batchJobs.update(job.id, {
      manifest,
      status,
      usageRecorded: manifest.filter(item => item.status === "succeeded").length,
    }))!
  }

  async cancel(jobId: string): Promise<BatchJob> {
    const job = await this.require(jobId)
    return (await this.adapter.batchJobs.update(job.id, {status: "cancelled"}))!
  }

  async retryFailed(jobId: string): Promise<BatchJob> {
    const job = await this.require(jobId)
    const manifest = job.manifest.map(item => item.status === "failed" ? {...item, status: "pending" as const, errorCode: undefined} : item)
    await this.adapter.batchJobs.update(job.id, {manifest, status: "queued"})
    return this.process(job.id)
  }

  async export(jobId: string): Promise<{manifest: BatchJob["manifest"]; succeeded: number; failed: number; fingerprint: string}> {
    const job = await this.require(jobId)
    return {
      manifest: job.manifest,
      succeeded: job.manifest.filter(item => item.status === "succeeded").length,
      failed: job.manifest.filter(item => item.status === "failed").length,
      fingerprint: `${job.id}:${job.manifest.length}:${job.updatedAt}`,
    }
  }

  async list(): Promise<BatchJob[]> {
    return this.adapter.batchJobs.findMany({}, {orderBy: "createdAt", order: "desc"})
  }

  private async require(jobId: string): Promise<BatchJob> {
    const job = await this.adapter.batchJobs.findById(jobId)
    if (!job) throw new AiError(AI_ERRORS.CONFIG_INVALID, {field: "batchJob", id: jobId})
    return job
  }
}
