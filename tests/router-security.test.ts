import "reflect-metadata"
import {describe, expect, it} from "bun:test"
import {makeKernel} from "./helpers.ts"
import {assertSafeEgressUrl, presetConfig, resolveAiConfig} from "../source/config.ts"
import {AiError} from "../source/errors.ts"

describe("routing", () => {
  it("selects a model by capability and explains the decision", async () => {
    const ai = await makeKernel()
    const decision = await ai.gateway.explain({capability: "embed", prompt: "bonjour"})
    expect(decision.selected).toBe("fake-embed")
    expect(decision.candidates[0].constraintsSatisfied).toContain("capability")
    expect(decision.currency).toBe("USD")
  })

  it("refuses when the context window cannot be satisfied", async () => {
    const ai = await makeKernel()
    await expect(ai.router.explain({
      capability: "chat", prompt: "x", contextTokens: 10_000_000, requestId: "ctx",
    })).rejects.toMatchObject({code: "AI-3001_ROUTE_NO_CANDIDATE"})
  })

  it("supports versioned route policies", async () => {
    const ai = await makeKernel()
    const policy = await ai.router.definePolicy({
      name: "cheap-first",
      version: 2,
      rules: [{capability: "chat", weightCost: 1, weightLatency: 0, weightQuality: 0}],
      fallback: [],
      degradation: [],
    })
    expect(policy.signedHash).toBeTruthy()
    const {decision} = await ai.router.route({
      capability: "chat", prompt: "bonjour", policy: "cheap-first", requestId: "policy-req",
    })
    expect(decision.policy).toBe("cheap-first")
    expect(decision.policyVersion).toBe(2)
  })

  it("blocks a global kill switch before any provider call", async () => {
    const ai = await makeKernel()
    await ai.governance.activateKillSwitch({scope: "global", reason: "incident"})
    await expect(ai.gateway.chat({prompt: "Bonjour"})).rejects.toMatchObject({code: "AI-9005_KILL_SWITCH_ACTIVE"})
  })

  it("blocks residency-incompatible models", async () => {
    const ai = await makeKernel({governance: {residency: ["eu"]}})
    await expect(ai.gateway.chat({prompt: "Bonjour"})).rejects.toMatchObject({code: "AI-3001_ROUTE_NO_CANDIDATE"})
  })
})

describe("egress security", () => {
  it("blocks loopback and private network targets by default", () => {
    expect(() => assertSafeEgressUrl("http://127.0.0.1:8080")).toThrow(AiError)
    expect(() => assertSafeEgressUrl("http://10.0.0.1")).toThrow(AiError)
    expect(() => assertSafeEgressUrl("http://169.254.169.254/latest/meta-data")).toThrow(AiError)
    expect(assertSafeEgressUrl("https://api.openai.com/v1").hostname).toBe("api.openai.com")
  })

  it("resolves all documented presets without secrets", () => {
    for (const preset of ["fake", "openai", "anthropic", "google", "mistral", "azure", "bedrock", "ollama", "multi"]) {
      const config = resolveAiConfig(presetConfig(preset))
      expect(config.defaultProvider).toBeTruthy()
      expect(config.capabilities).toContain("foundation")
    }
  })

  it("rejects an unsupported capability dependency", () => {
    expect(() => resolveAiConfig({capabilities: ["tools"]})).toThrow(AiError)
  })
})
