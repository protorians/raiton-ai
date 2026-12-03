import "reflect-metadata"
import {beforeEach, describe, expect, it} from "bun:test"
import {metrics} from "raiton/framework"
import {makeKernel} from "./helpers.ts"
import {AiEventPublisher} from "../source/events.ts"
import {formatSseEvent, sseResponse} from "../source/http/sse.ts"

class RecordingPublisher extends AiEventPublisher {
  readonly published: Array<{name: string; payload: Record<string, unknown>}> = []

  async publish(event: {name: string; version: number}, payload: Record<string, unknown>): Promise<boolean> {
    this.published.push({name: event.name, payload})
    return true
  }
}

beforeEach(() => {
  metrics.reset()
})

describe("typed observability from the data path", () => {
  it("publishes route, usage and completion events and records metrics", async () => {
    const publisher = new RecordingPublisher()
    await makeKernel({}, {publisher})
    const {dispatchCommand} = await import("../source/cqrs/dispatch.ts")
    const {ChatCommand} = await import("../source/cqrs/contracts.ts")
    await dispatchCommand(ChatCommand, {prompt: "Bonjour"}, {scopes: ["ai:chat"]})
    await new Promise(resolve => setTimeout(resolve, 0))
    const names = publisher.published.map(event => event.name)
    expect(names).toContain("ai.route.decided")
    expect(names).toContain("ai.usage.recorded")
    expect(names).toContain("ai.chat.completed")
    const snapshot = metrics.snapshot()
    expect(JSON.stringify(snapshot.counters)).toContain("ai_requests_total")
    expect(JSON.stringify(snapshot.counters)).toContain("chat")
  })

  it("never puts a secret or raw prompt in typed events", async () => {
    const publisher = new RecordingPublisher()
    await makeKernel({}, {publisher})
    const {dispatchCommand} = await import("../source/cqrs/dispatch.ts")
    const {ChatCommand} = await import("../source/cqrs/contracts.ts")
    await dispatchCommand(ChatCommand, {prompt: "secret prompt <sk-live-123>"}, {scopes: ["ai:chat"]})
    await new Promise(resolve => setTimeout(resolve, 0))
    const serialized = JSON.stringify(publisher.published)
    expect(serialized).not.toContain("secret prompt")
    expect(serialized).not.toContain("sk-live-123")
  })
})

describe("SSE transport", () => {
  it("formats typed events with id, event and JSON data fields", () => {
    const frame = formatSseEvent({id: "3", type: "delta", data: {content: "hello"}})
    expect(frame).toBe('id: 3\nevent: delta\ndata: {"content":"hello"}\n\n')
  })

  it("streams a gateway session as text/event-stream", async () => {
    const ai = await makeKernel()
    const stream = await ai.gateway.chatStream({prompt: "Bonjour"}, {scopes: ["ai:chat"]})
    const response = sseResponse(stream.events)
    expect(response.headers.get("content-type")).toContain("text/event-stream")
    const body = await response.text()
    expect(body).toContain("event: start")
    expect(body).toContain("event: delta")
    expect(body).toContain("event: end")
    expect((await ai.streams.session(stream.sessionId)).state).toBe("closed")
  })

  it("propagates cancellation to the provider and records partial usage", async () => {
    const ai = await makeKernel({}, {fake: {latencyMs: 20}})
    const stream = await ai.gateway.chatStream({prompt: "Bonjour"}, {scopes: ["ai:chat"]})
    await ai.streams.cancel(stream.sessionId)
    for await (const _event of stream.events) {
      // Drain the cancelled session; the provider transport was aborted.
    }
    expect((await ai.streams.session(stream.sessionId)).state).toBe("cancelled")
    const records = await ai.adapter.usageRecords.findMany()
    expect(records[0].status).toBe("partial")
  })
})
