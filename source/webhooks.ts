import type {AiAdapter, WebhookSubscription } from "./types.ts"
import {AiError, AI_ERRORS} from "./errors.ts"
import {hmac, sha256} from "./utils/crypto.ts"

export interface WebhookDelivery {
  subscriptionId: string
  event: string
  status: "delivered" | "failed"
  attempts: number
  statusCode?: number
  error?: string
}

export type WebhookTransport = (url: string, init: {body: string; headers: Record<string, string>}) => Promise<{status: number}>

const DEFAULT_TRANSPORT: WebhookTransport = async (url, init) => {
  const response = await fetch(url, {method: "POST", body: init.body, headers: init.headers})
  return {status: response.status}
}

/**
 * Signed webhook delivery with retry, replay protection and a bounded DLQ
 * recorded as an audit entry. The secret is referenced, never returned.
 */
export class WebhookService {
  constructor(
    private readonly adapter: AiAdapter,
    private readonly transport: WebhookTransport = DEFAULT_TRANSPORT,
  ) {}

  async subscribe(input: {url: string; events: string[]; secretRef?: string}): Promise<WebhookSubscription> {
    if (!/^https:\/\//.test(input.url) && !/^http:\/\/localhost/.test(input.url)) {
      throw new AiError(AI_ERRORS.SSRF_BLOCKED, {reason: "webhook-https-required", url: input.url})
    }
    return this.adapter.webhooks.create({
      url: input.url,
      events: input.events,
      secretRef: input.secretRef ?? null,
      status: "active",
      failures: 0,
    })
  }

  signature(payload: string, secret: string, timestamp = Date.now()): string {
    return hmac(`${timestamp}.${payload}`, secret)
  }

  verify(payload: string, secret: string, signature: string, timestamp: number, toleranceSeconds = 300): boolean {
    if (Math.abs(Date.now() - timestamp) > toleranceSeconds * 1000) return false
    return this.signature(payload, secret, timestamp) === signature
  }

  async deliver(subscription: WebhookSubscription, event: string, data: Record<string, unknown>, secret: string): Promise<WebhookDelivery> {
    if (subscription.status !== "active") {
      throw new AiError(AI_ERRORS.CONFIG_INVALID, {field: "webhook", id: subscription.id, status: subscription.status})
    }
    const payload = JSON.stringify({event, data, id: sha256(JSON.stringify({event, data, at: Date.now()})).slice(0, 24)})
    let attempts = 0
    let lastError: string | undefined
    let statusCode: number | undefined
    while (attempts < 3) {
      attempts += 1
      const timestamp = Date.now()
      try {
        const response = await this.transport(subscription.url, {
          body: payload,
          headers: {
            "content-type": "application/json",
            "x-raiton-event": event,
            "x-raiton-timestamp": String(timestamp),
            "x-raiton-signature": this.signature(payload, secret, timestamp),
          },
        })
        statusCode = response.status
        if (response.status >= 200 && response.status < 300) {
          return {subscriptionId: subscription.id, event, status: "delivered", attempts, statusCode}
        }
        lastError = `HTTP ${response.status}`
      } catch (error: any) {
        lastError = String(error?.message ?? error)
      }
      await new Promise(resolve => setTimeout(resolve, 20 * attempts))
    }
    await this.adapter.webhooks.update(subscription.id, {failures: subscription.failures + 1})
    await this.adapter.auditRecords.create({
      type: "ai.webhook.dlq",
      actorId: null,
      tenantId: null,
      resource: subscription.url,
      decision: "dead-letter",
      correlationId: null,
      beforeHash: null,
      afterHash: sha256(payload),
      occurredAt: new Date().toISOString(),
      metadata: {event, attempts, error: lastError},
    })
    return {subscriptionId: subscription.id, event, status: "failed", attempts, statusCode, error: lastError}
  }

  async list(): Promise<WebhookSubscription[]> {
    return this.adapter.webhooks.findMany({}, {orderBy: "createdAt", order: "desc"})
  }
}
