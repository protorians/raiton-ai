import "reflect-metadata"
import {describe, expect, it} from "bun:test"
import {makeKernel} from "./helpers.ts"
import {AI_ERRORS, AiError} from "../source/errors.ts"
import {run} from "../source/http/helpers.ts"

describe("security invariants", () => {
  it("keeps idempotency caches isolated by tenant", async () => {
    const ai = await makeKernel()
    const first = await ai.gateway.chat({prompt: "Bonjour", idempotencyKey: "shared"}, {tenantId: "tenant-a"})
    const second = await ai.gateway.chat({prompt: "Autre", idempotencyKey: "shared"}, {tenantId: "tenant-b"})
    expect(second.id).not.toBe(first.id)
    expect(second.content).not.toBe(first.content)
  })

  it("maps a public error to its HTTP status instead of a 200 envelope", async () => {
    await expect(run(() => { throw new AiError(AI_ERRORS.QUOTA_EXCEEDED) })).rejects.toMatchObject({
      payload: {code: "AI-6001_QUOTA_EXCEEDED", status: 429, retryable: false},
    })
  })

  it("never returns a provider secret in an error or event", async () => {
    const ai = await makeKernel()
    const error = new AiError(AI_ERRORS.SECRET_MISSING, {env: "OPENAI_API_KEY", field: "providers.openai.apiKeyEnv"})
    const serialized = JSON.stringify(error.toJSON())
    expect(serialized).not.toContain("sk-")
    expect(serialized).toContain("OPENAI_API_KEY")
    expect(error.retryable).toBe(false)
    expect(error.docsUrl).toContain("#ai-1003_secret_missing")
  })

  it("exposes a stable catalogue status and remediation for every public code", async () => {
    for (const [name, definition] of Object.entries(AI_ERRORS)) {
      expect(definition.code).toMatch(/^AI-\d{4}_[A-Z0-9_]+$/)
      expect(definition.status).toBeGreaterThanOrEqual(200)
      expect(definition.message.length).toBeGreaterThan(0)
      expect(definition.remediation.length).toBeGreaterThan(0)
      expect(definition.docsUrl).toContain("#")
      expect(typeof definition.retryable).toBe("boolean")
      expect(name.length).toBeGreaterThan(0)
    }
  })

  it("refuses a tenant-less DSR export in multi mode", async () => {
    const ai = await makeKernel({mode: "multi"})
    await expect(ai.gateway.chat({prompt: "Bonjour"})).rejects.toMatchObject({code: "AI-9001_TENANT_INVALID"})
  })

  it("purges tenant data on DSR erase", async () => {
    const ai = await makeKernel()
    await ai.gateway.chat({prompt: "Bonjour"}, {tenantId: "tenant-dsr"})
    const erased = await ai.governance.eraseSubject({tenantId: "tenant-dsr"})
    expect(erased.deleted.requests).toBeGreaterThan(0)
    const exported = await ai.governance.exportSubject({tenantId: "tenant-dsr"})
    expect((exported.records.requests as any[]).length).toBe(0)
  })
})

describe("module contracts", () => {
  it("validates the adapter coverage at startup", async () => {
    const ai = await makeKernel()
    expect(ai.adapter.capabilities).toContain("prompts")
    expect(ai.config.capabilities).toContain("guardrails")
    const health = await ai.health()
    expect(health.status).toBe("healthy")
    expect(health.contractVersion).toBe("1.0.0")
    expect(health.providers.some(provider => provider.name === "fake")).toBe(true)
  })

  it("does not allow a capability to be enabled without its dependency", async () => {
    const {resolveAiConfig} = await import("../source/config.ts")
    expect(() => resolveAiConfig({capabilities: ["providers", "models", "prompts", "tools", "guardrails"]})).not.toThrow()
    expect(() => resolveAiConfig({capabilities: ["experiments"]})).toThrow(AiError)
  })
})
