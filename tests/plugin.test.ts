import "reflect-metadata"
import {beforeEach, describe, expect, it} from "bun:test"
import {Application, PluginScope, RaitonConfig} from "raiton/core"
import {AiPlugin, aiHealth} from "../source/plugin.ts"
import {AiRuntime} from "../source/kernel.ts"
import {MemoryAiAdapter} from "../source/adapters/memory.ts"

beforeEach(() => {
  AiRuntime.reset()
  RaitonConfig.reset()
})

describe("AiPlugin", () => {
  it("configures the runtime, seeds defaults and exposes health", async () => {
    RaitonConfig.current.set("ai", {
      enabled: true,
      module: {
        defaultProvider: "fake",
        defaultModel: "fake-chat",
        capabilities: ["providers", "models", "routing", "prompts", "tools", "guardrails", "usage", "cache"],
      },
    } as any)
    AiRuntime.configure({defaultProvider: "fake", capabilities: ["providers", "models"]}, {
      adapter: new MemoryAiAdapter(),
      validateSecrets: false,
    })
    const scope = new PluginScope()
    await new AiPlugin().setup(scope)
    expect(AiRuntime.current).toBeTruthy()
    expect(AiRuntime.current!.config.capabilities).toContain("prompts")
    expect(await AiRuntime.current!.adapter.models.count()).toBeGreaterThan(0)
    const health = await aiHealth(AiRuntime.current)
    expect(health.adapter).toBe("memory")
    expect(health.checks.length).toBeGreaterThan(0)
    expect(Application.container).toBeDefined()
  })

  it("reports an unhealthy state when no kernel is configured", async () => {
    const health = await aiHealth(null)
    expect(health.status).toBe("unhealthy")
    expect(health.checks[0].remediation).toContain("AiPlugin")
  })
})
