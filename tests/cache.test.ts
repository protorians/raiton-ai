import "reflect-metadata"
import {describe, expect, it} from "bun:test"
import {makeKernel} from "./helpers.ts"

describe("cache", () => {
  it("never serves an entry across tenants", async () => {
    const ai = await makeKernel()
    await ai.cache.set({key: "shared-key", tenantId: "tenant-a", provider: "fake", model: "fake-chat", payload: {ok: true}})
    await expect(ai.cache.get("shared-key", {tenantId: "tenant-b"})).rejects.toMatchObject({
      code: "AI-7002_CACHE_TENANT_MISMATCH",
    })
    expect((await ai.cache.get("shared-key", {tenantId: "tenant-a"})).hit).toBe(true)
  })

  it("invalidates entries on prompt, model and tenant changes", async () => {
    const ai = await makeKernel()
    await ai.cache.set({key: "k1", tenantId: "t", provider: "fake", model: "fake-chat", promptVersion: "p@1", payload: {a: 1}})
    await ai.cache.set({key: "k2", tenantId: "t", provider: "fake", model: "fake-chat", promptVersion: "p@2", payload: {a: 2}})
    expect(await ai.cache.invalidate({tenantId: "t", promptVersion: "p@1"})).toBe(1)
    expect((await ai.cache.get("k2", {tenantId: "t"})).hit).toBe(true)
  })

  it("supports opt-in semantic lookup with a declared threshold", async () => {
    const ai = await makeKernel({cache: {semantic: true, semanticThreshold: 0.99}})
    await ai.cache.set({key: "exact", tenantId: "t", provider: "fake", model: "fake-chat", text: "la capitale de la France", payload: {content: "Paris"}})
    const hit = await ai.cache.semanticGet({tenantId: "t", text: "la capitale de la France", key: "other"})
    expect(hit.hit).toBe(true)
    expect(hit.similarity).toBeGreaterThan(0.99)
  })

  it("separates cache entries by tool schema and sampling parameters", async () => {
    const ai = await makeKernel()
    const tool = (inputSchema: Record<string, unknown>) => ({
      name: "lookup",
      description: "Lookup",
      inputSchema,
      strict: true,
      sideEffect: "none" as const,
      scopes: [],
      timeoutMs: 1_000,
    })
    const first = await ai.gateway.chat({
      prompt: "Bonjour",
      cache: true,
      tools: [tool({type: "object", properties: {city: {type: "string"}}})],
    })
    const second = await ai.gateway.chat({
      prompt: "Bonjour",
      cache: true,
      tools: [tool({type: "object", properties: {country: {type: "string"}}})],
    })
    expect(first.cached).toBe(false)
    expect(second.cached).toBe(false)

    const seeded = await ai.gateway.chat({prompt: "Bonjour", cache: true, seed: 7})
    const reseeded = await ai.gateway.chat({prompt: "Bonjour", cache: true, seed: 8})
    expect(seeded.cached).toBe(false)
    expect(reseeded.cached).toBe(false)
  })

  it("does not cache creative or high-temperature calls by default", async () => {
    const ai = await makeKernel()
    const first = await ai.gateway.chat({prompt: "Bonjour", cache: true, temperature: 1})
    const second = await ai.gateway.chat({prompt: "Bonjour", cache: true, temperature: 1})
    expect(first.cached).toBe(false)
    expect(second.cached).toBe(false)
  })

  it("deduplicates concurrent producers with single-flight", async () => {
    const ai = await makeKernel()
    let calls = 0
    const produce = async () => { calls += 1; await new Promise(resolve => setTimeout(resolve, 5)); return "value" }
    const [a, b] = await Promise.all([
      ai.cache.singleFlight("k", produce),
      ai.cache.singleFlight("k", produce),
    ])
    expect(a).toBe("value")
    expect(b).toBe("value")
    expect(calls).toBe(1)
  })

  it("prunes only expired entries during maintenance", async () => {
    const ai = await makeKernel()
    const live = await ai.cache.set({key: "live", tenantId: null, provider: "fake", model: "fake-chat", payload: {a: 1}})
    const expired = await ai.cache.set({key: "expired", tenantId: null, provider: "fake", model: "fake-chat", payload: {a: 2}})
    await ai.adapter.cacheEntries.update(expired.id, {expiresAt: new Date(Date.now() - 1_000).toISOString()})
    expect(await ai.cache.pruneExpired()).toBe(1)
    expect(await ai.adapter.cacheEntries.findById(live.id)).toBeTruthy()
    expect((await ai.cache.get("live", {tenantId: null})).hit).toBe(true)
  })

  it("detects a corrupted entry", async () => {
    const ai = await makeKernel()
    const entry = await ai.cache.set({key: "corrupt", tenantId: null, provider: "fake", model: "fake-chat", payload: {a: 1}})
    await ai.adapter.cacheEntries.update(entry.id, {payload: {a: 2}})
    const tampered = await ai.adapter.cacheEntries.findById(entry.id)
    await expect(ai.cache.verify(tampered!)).rejects.toMatchObject({code: "AI-7001_CACHE_CORRUPTED"})
  })
})
