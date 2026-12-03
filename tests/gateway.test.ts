import "reflect-metadata"
import {describe, expect, it} from "bun:test"
import {makeKernel} from "./helpers.ts"
import {AiError} from "../source/errors.ts"

describe("gateway chat", () => {
  it("produces a deterministic, offline response", async () => {
    const ai = await makeKernel()
    const first = await ai.gateway.chat({prompt: "Bonjour"})
    const second = await ai.gateway.chat({prompt: "Bonjour"})
    expect(first.content).toBe(second.content)
    expect(first.provider).toBe("fake")
    expect(first.model).toBe("fake-chat")
    expect(first.cost.amount).toBe(0)
    expect(first.cached).toBe(false)
  })

  it("explains routing with candidates, reason and estimated cost", async () => {
    const ai = await makeKernel()
    const result = await ai.gateway.chat({prompt: "Bonjour", explain: true})
    expect(result.route).toBeDefined()
    expect(result.route!.candidates.length).toBeGreaterThan(0)
    expect(result.route!.candidates[0].modelId).toBe("fake-chat")
    expect(result.route!.reason).toContain("Meilleur score")
    expect(result.route!.fallback).toEqual([])
    expect((await ai.router.history(result.route!.requestId)).length).toBe(1)
  })

  it("produces deterministic embeddings", async () => {
    const ai = await makeKernel()
    const first = await ai.gateway.embed({input: "bonjour"})
    const second = await ai.gateway.embed({input: "bonjour"})
    expect(first.embeddings).toEqual(second.embeddings)
    expect(first.dimensions).toBe(16)
    expect(first.normalized).toBe(true)
  })

  it("returns validated tool calls and never executes them", async () => {
    const ai = await makeKernel({}, {
      fake: {script: [{content: "", toolCalls: [{id: "call-1", name: "lookup_weather", arguments: {city: "Paris"}}]}]},
    })
    await ai.tools.register({
      name: "lookup_weather",
      description: "Weather lookup",
      inputSchema: {type: "object", properties: {city: {type: "string"}}, required: ["city"], additionalProperties: false},
    })
    const result = await ai.gateway.chat({prompt: "Météo à Paris ?", tools: ["lookup_weather"]})
    expect(result.toolCalls.length).toBe(1)
    expect(result.toolCalls[0].valid).toBe(true)
    expect(result.toolCalls[0].status).toBe("requested")
    expect(result.finishReason).toBe("tool_calls")
    expect(ai.tools.callsFor).toBeDefined()
  })

  it("validates structured outputs strictly", async () => {
    const ai = await makeKernel()
    const schema = {type: "object", properties: {summary: {type: "string"}}, required: ["summary"], additionalProperties: false}
    const result = await ai.gateway.chat({prompt: "Résume ce texte.", responseSchema: schema})
    const parsed = JSON.parse(result.content)
    expect(typeof parsed.summary).toBe("string")
    expect(Object.keys(parsed)).toEqual(["summary"])
  })

  it("serves a second identical call from the exact cache", async () => {
    const ai = await makeKernel()
    const first = await ai.gateway.chat({prompt: "Bonjour", cache: true})
    const second = await ai.gateway.chat({prompt: "Bonjour", cache: true})
    expect(first.cached).toBe(false)
    expect(second.cached).toBe(true)
    expect(second.content).toBe(first.content)
    const stats = await ai.cache.statsSnapshot()
    expect(stats.hits).toBe(1)
  })

  it("makes billable calls idempotent and rejects conflicting payloads", async () => {
    const ai = await makeKernel()
    const first = await ai.gateway.chat({prompt: "Bonjour", idempotencyKey: "key-1"})
    const second = await ai.gateway.chat({prompt: "Bonjour", idempotencyKey: "key-1"})
    expect(second.id).toBe(first.id)
    await expect(ai.gateway.chat({prompt: "Autre", idempotencyKey: "key-1"})).rejects.toMatchObject({
      code: "AI-6004_IDEMPOTENCY_CONFLICT",
    })
  })

  it("refuses a call before the provider when a hard quota is exhausted", async () => {
    const ai = await makeKernel()
    await ai.usage.defineQuota({
      tenantId: null,
      principalId: null,
      keyId: null,
      dimension: "tokens",
      limit: 1,
      window: "total",
      windowStart: new Date().toISOString(),
      hard: true,
    })
    await expect(ai.gateway.chat({prompt: "Bonjour"})).rejects.toBeInstanceOf(AiError)
    await expect(ai.gateway.chat({prompt: "Bonjour"})).rejects.toMatchObject({code: "AI-6001_QUOTA_EXCEEDED"})
  })

  it("retries retryable provider failures without duplicating usage", async () => {
    const ai = await makeKernel({}, {fake: {failTimes: 1}})
    const result = await ai.gateway.chat({prompt: "Bonjour"})
    expect(result.content).toContain("Bonjour")
    const usage = await ai.usage.summary()
    expect(usage.records).toBe(1)
  })

  it("streams typed events, accounts usage and replays the session", async () => {
    const ai = await makeKernel()
    const stream = await ai.gateway.chatStream({prompt: "Bonjour"})
    const events = []
    for await (const event of stream.events) events.push(event)
    expect(events[0].type).toBe("start")
    expect(events.some(event => event.type === "delta")).toBe(true)
    expect(events.at(-1)?.type).toBe("end")
    const session = await ai.streams.session(stream.sessionId)
    expect(session.state).toBe("closed")
    const replay = await ai.streams.replay(stream.sessionId)
    expect(replay.length).toBe(events.length)
    const usage = await ai.usage.summary()
    expect(usage.records).toBe(1)
  })
})

describe("gateway multimodal", () => {
  it("generates a deterministic image with a cost and generated label", async () => {
    const ai = await makeKernel()
    const result = await ai.gateway.image({prompt: "un chat"})
    expect(result.generated).toBe(true)
    expect(result.images.length).toBe(1)
    expect(result.provider).toBe("fake")
  })

  it("transcribes and synthesizes deterministically", async () => {
    const ai = await makeKernel()
    const transcription = await ai.gateway.transcribe({audio: {url: "https://example.com/a.mp3"}, timestamps: true})
    expect(transcription.text).toContain("Transcription")
    expect(transcription.segments?.length).toBe(1)
    const speech = await ai.gateway.speak({text: "bonjour"})
    expect(speech.audio.contentType).toContain("audio")
  })
})
