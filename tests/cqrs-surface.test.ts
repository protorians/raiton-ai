import "reflect-metadata"
import {describe, expect, it} from "bun:test"
import {makeKernel} from "./helpers.ts"
import * as C from "../source/cqrs/contracts.ts"
import {dispatchCommand, dispatchQuery} from "../source/cqrs/dispatch.ts"
import {assertCapability, capabilitiesForPath} from "../source/capabilities.ts"

describe("CQRS surface convergence", () => {
  it("serves chat and read queries through the registered CQRS handlers", async () => {
    const ai = await makeKernel()
    const chat = await dispatchCommand<any>(C.ChatCommand, {prompt: "Bonjour"}, {tenantId: "tenant-cqrs"})
    expect(chat.content).toContain("Bonjour")
    expect(chat.requestId).toBeTruthy()
    const models = await dispatchQuery<any[]>(C.ListModelsQuery, {capability: "chat"})
    expect(models.some(model => model.name === "fake-chat")).toBe(true)
  })

  it("keeps the tenant server-side when a body tries to override it", async () => {
    const ai = await makeKernel()
    await dispatchCommand(C.ChatCommand, {prompt: "Bonjour", tenantId: "client-tenant"}, {tenantId: "server-tenant"})
    const usage = await ai.adapter.usageRecords.findMany()
    expect(usage[0].tenantId).toBe("server-tenant")
  })
})

describe("capability gating", () => {
  it("refuses a CQRS command whose capability is disabled", async () => {
    const ai = await makeKernel({capabilities: ["foundation", "providers", "models", "routing"]})
    expect(() => assertCapability(ai.config, "prompts", {surface: "cqrs"})).toThrow()
    await expect(dispatchCommand(C.PublishPromptCommand, {
      prompt: {name: "demo", messages: [{role: "user", content: "hello"}]},
    })).rejects.toMatchObject({code: "AI-1009_CAPABILITY_DISABLED"})
  })

  it("maps routes to their owning capability", () => {
    expect(capabilitiesForPath("/ai/prompts")).toEqual(["prompts"])
    expect(capabilitiesForPath("/ai/chat/stream")).toEqual(["streaming", "routing"])
    expect(capabilitiesForPath("/v1/chat/completions")).toEqual(["compat"])
    expect(capabilitiesForPath("/ai/health")).toEqual(["foundation"])
  })
})

describe("scope enforcement", () => {
  it("refuses an empty or insufficient scope set", async () => {
    await makeKernel()
    await expect(dispatchCommand(C.ChatCommand, {prompt: "Bonjour"}, {scopes: []}))
      .rejects.toMatchObject({code: "AI-9002_SCOPE_DENIED"})
    await expect(dispatchCommand(C.ChatCommand, {prompt: "Bonjour"}, {scopes: ["ai:read"]}))
      .rejects.toMatchObject({code: "AI-9002_SCOPE_DENIED"})
  })

  it("accepts an exact scope, a namespace wildcard or the admin scope", async () => {
    await makeKernel()
    for (const scopes of [["ai:chat"], ["ai:*"], ["ai:admin"], ["*"]]) {
      const result = await dispatchCommand<any>(C.ChatCommand, {prompt: "Bonjour"}, {scopes})
      expect(result.content).toContain("Bonjour")
    }
  })
})
