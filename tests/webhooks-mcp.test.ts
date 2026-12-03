import "reflect-metadata"
import {describe, expect, it} from "bun:test"
import {makeKernel} from "./helpers.ts"
import {WebhookService} from "../source/webhooks.ts"
import {assembleToolCallDeltas} from "../source/streaming.ts"
import {AI_MCP_TOOLS, mcpManifest, scopeForCapability} from "../source/mcp.ts"
import {AiMcpServer} from "../source/mcp-server.ts"
import {compileMcp} from "raiton/core"
import {handleMcpRequest} from "raiton/framework"

describe("webhooks", () => {
  it("signs, verifies and delivers with replay protection", async () => {
    const ai = await makeKernel()
    const webhooks = new WebhookService(ai.adapter, async () => ({status: 200}))
    const subscription = await webhooks.subscribe({url: "https://example.com/hook", events: ["ai.chat.completed"]})
    const secret = "webhook-secret"
    const payload = JSON.stringify({hello: "world"})
    const timestamp = Date.now()
    const signature = webhooks.signature(payload, secret, timestamp)
    expect(webhooks.verify(payload, secret, signature, timestamp)).toBe(true)
    expect(webhooks.verify(payload, secret, signature, timestamp - 600_000)).toBe(false)
    const delivery = await webhooks.deliver(subscription, "ai.chat.completed", {requestId: "r1"}, secret)
    expect(delivery.status).toBe("delivered")
    expect(delivery.attempts).toBe(1)
  })

  it("dead-letters after bounded retries and audits the failure", async () => {
    const ai = await makeKernel()
    const webhooks = new WebhookService(ai.adapter, async () => ({status: 500}))
    const subscription = await webhooks.subscribe({url: "https://example.com/hook", events: ["*"]})
    const delivery = await webhooks.deliver(subscription, "ai.chat.failed", {requestId: "r2"}, "secret")
    expect(delivery.status).toBe("failed")
    expect(delivery.attempts).toBe(3)
    const audit = await ai.adapter.auditRecords.findOne({type: "ai.webhook.dlq"})
    expect(audit).toBeTruthy()
  })
})

describe("stream assembly", () => {
  it("assembles tool-call deltas and rejects invalid JSON without coercion", () => {
    const calls = assembleToolCallDeltas([
      {id: "1", type: "start", data: {}},
      {id: "2", type: "tool_call_delta", data: {toolCall: {id: "c1", name: "look", arguments: "{\"q\":"}}},
      {id: "3", type: "tool_call_delta", data: {toolCall: {id: "c1", arguments: "\"paris\"}"}}},
      {id: "4", type: "tool_call_delta", data: {toolCall: {id: "c2", name: "bad", arguments: "{oops"}}},
    ])
    expect(calls.find(call => call.id === "c1")?.arguments).toEqual({q: "paris"})
    expect(calls.find(call => call.id === "c2")?.arguments).toBe("{oops")
  })
})

describe("MCP catalogue", () => {
  it("declares scopes, schemas and a manifest for the documented tools", () => {
    expect(AI_MCP_TOOLS.map(tool => tool.name)).toEqual(expect.arrayContaining([
      "ai.chat", "ai.embed", "ai.rerank", "ai.transcribe", "ai.speech",
      "ai.image", "ai.models", "ai.cost", "ai.prompt", "ai.eval", "ai.route.explain",
    ]))
    expect(scopeForCapability("chat")).toBe("ai:chat")
    expect(mcpManifest().contractVersion).toBe("1.0.0")
    expect(mcpManifest().resources.length).toBeGreaterThan(0)
  })

  it("registers the runtime MCP server and enforces scopes", async () => {
    await makeKernel()
    const entry = compileMcp(AiMcpServer)
    expect(entry).toBeTruthy()
    const listed = await handleMcpRequest(entry!, {jsonrpc: "2.0", id: 1, method: "tools/list"})
    const names = ((listed.message as any).result.tools as Array<{name: string}>).map(tool => tool.name)
    expect(names).toEqual(expect.arrayContaining(["ai.chat", "ai.embed", "ai.rerank", "ai.models", "ai.cost"]))

    const allowed = await handleMcpRequest(entry!, {
      jsonrpc: "2.0",
      id: 2,
      method: "tools/call",
      params: {name: "ai.chat", arguments: {prompt: "Bonjour"}},
    }, {scopes: ["ai:chat"]})
    expect((allowed.message as any).result.structuredContent.content).toContain("Bonjour")

    const denied = await handleMcpRequest(entry!, {
      jsonrpc: "2.0",
      id: 3,
      method: "tools/call",
      params: {name: "ai.chat", arguments: {prompt: "Bonjour"}},
    }, {scopes: []})
    expect((denied.message as any).result.isError).toBe(true)
  })
})
