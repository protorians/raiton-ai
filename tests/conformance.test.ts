import "reflect-metadata"
import {describe, expect, it} from "bun:test"
import {makeKernel} from "./helpers.ts"

describe("billable call invariants", () => {
  it("replays a concurrent call with the same idempotency key and bills it once", async () => {
    const ai = await makeKernel()
    const [first, second] = await Promise.all([
      ai.gateway.chat({prompt: "Bonjour", idempotencyKey: "concurrent-key"}),
      ai.gateway.chat({prompt: "Bonjour", idempotencyKey: "concurrent-key"}),
    ])
    expect(second.id).toBe(first.id)
    expect(second.requestId).toBe(first.requestId)
    const usage = await ai.usage.summary()
    expect(usage.records).toBe(1)
  })

  it("does not poison an idempotency key after a failed call", async () => {
    const ai = await makeKernel({
      providers: {fake: {kind: "fake", retry: {maxAttempts: 1, baseDelayMs: 0, maxDelayMs: 0, jitter: false}}},
    }, {fake: {failTimes: 1}})
    // Keep the injected failure on the completion call, not on the moderation guardrail.
    await ai.guardrails.definePolicy({
      name: "default",
      version: 2,
      scope: {},
      rules: [
        {type: "pii", enabled: true, action: "mask"},
        {type: "injection", enabled: true, action: "block"},
        {type: "moderation", enabled: false, action: "allow"},
        {type: "output-schema", enabled: true, action: "block"},
      ],
      failureMode: "fail-closed",
      mode: "enforce",
    })
    await expect(ai.gateway.chat({prompt: "Bonjour", idempotencyKey: "retry-key"})).rejects.toMatchObject({
      code: "AI-3004_ROUTE_FALLBACK_EXHAUSTED",
    })
    const retried = await ai.gateway.chat({prompt: "Bonjour", idempotencyKey: "retry-key"})
    expect(retried.content).toContain("Bonjour")
    expect((await ai.usage.summary()).records).toBe(1)
  })

  it("makes embeddings idempotent and records a cache hit with avoided cost", async () => {
    const ai = await makeKernel()
    const first = await ai.gateway.embed({input: "bonjour", cache: true})
    const second = await ai.gateway.embed({input: "bonjour", cache: true})
    expect(second.embeddings).toEqual(first.embeddings)
    const page = await ai.usage.list({}, 10, 0)
    expect(page.items.map(record => record.status).sort()).toEqual(["cached", "succeeded"])
    expect((await ai.cache.statsSnapshot()).hits).toBe(1)
  })

  it("replays an embedding call with the same idempotency key", async () => {
    const ai = await makeKernel()
    const first = await ai.gateway.embed({input: "bonjour", idempotencyKey: "embed-key"})
    const second = await ai.gateway.embed({input: "bonjour", idempotencyKey: "embed-key"})
    expect(second.embeddings).toEqual(first.embeddings)
    expect((await ai.usage.summary()).records).toBe(1)
  })
})

describe("quota reservations on every billable path", () => {
  async function exhausted(kernel: Awaited<ReturnType<typeof makeKernel>>, limit = 1) {
    await kernel.usage.defineQuota({
      tenantId: null,
      principalId: null,
      keyId: null,
      dimension: "tokens",
      limit,
      window: "total",
      windowStart: new Date().toISOString(),
      hard: true,
    })
  }

  it("refuses embeddings before the provider call", async () => {
    const ai = await makeKernel()
    await exhausted(ai)
    await expect(ai.gateway.embed({input: "bonjour"})).rejects.toMatchObject({code: "AI-6001_QUOTA_EXCEEDED"})
    expect((await ai.usage.summary()).records).toBe(0)
  })

  it("refuses rerank before the provider call", async () => {
    const ai = await makeKernel()
    await exhausted(ai)
    await expect(ai.gateway.rerank({query: "bonjour", documents: ["bonjour le monde"]})).rejects.toMatchObject({
      code: "AI-6001_QUOTA_EXCEEDED",
    })
    expect((await ai.usage.summary()).records).toBe(0)
  })

  it("refuses image, speech and transcription before the provider call", async () => {
    const ai = await makeKernel()
    await exhausted(ai, 0)
    await expect(ai.gateway.image({prompt: "un chat"})).rejects.toMatchObject({code: "AI-6001_QUOTA_EXCEEDED"})
    await expect(ai.gateway.speak({text: "bonjour"})).rejects.toMatchObject({code: "AI-6001_QUOTA_EXCEEDED"})
    await expect(ai.gateway.transcribe({audio: {url: "https://example.com/a.mp3"}})).rejects.toMatchObject({
      code: "AI-6001_QUOTA_EXCEEDED",
    })
    expect((await ai.usage.summary()).records).toBe(0)
  })

  it("settles only the quota that owns the reservation", async () => {
    const ai = await makeKernel()
    const quota = {principalId: null, keyId: null, dimension: "tokens" as const, limit: 1_000, window: "total" as const, windowStart: new Date().toISOString(), hard: true}
    const tenantA = await ai.usage.defineQuota({...quota, tenantId: "tenant-a"})
    const tenantB = await ai.usage.defineQuota({...quota, tenantId: "tenant-b"})
    const reservations = await ai.usage.reserve({tenantId: "tenant-a"}, "request-a", {tokens: 100})
    await ai.usage.settle(reservations, "request-a", {tokens: 50})
    const quotas = await ai.adapter.quotas.findMany()
    expect(quotas.find(candidate => candidate.id === tenantA.id)?.used).toBe(50)
    expect(quotas.find(candidate => candidate.id === tenantB.id)?.used).toBe(0)
  })
})
