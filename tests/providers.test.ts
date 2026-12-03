import "reflect-metadata"
import {describe, expect, it} from "bun:test"
import {HttpProvider, classifyProviderError} from "../source/providers/http.ts"
import {FakeProvider} from "../source/providers/fake.ts"
import {ProviderRegistry} from "../source/providers/registry.ts"
import {resolveAiConfig} from "../source/config.ts"
import {isAiError} from "../source/errors.ts"

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {status, headers: {"content-type": "application/json"}})
}

describe("HTTP provider adapters", () => {
  it("maps an OpenAI-compatible chat response and tool calls", async () => {
    const provider = new HttpProvider({
      kind: "openai",
      baseUrl: "https://api.example.com/v1",
      apiKey: "test-key",
      fetchImpl: (async (_url: any, init: any) => {
        const body = JSON.parse(String(init.body))
        expect(body.model).toBe("gpt-test")
        expect(body.tools[0].function.name).toBe("lookup")
        return jsonResponse({
          id: "chatcmpl-1",
          model: "gpt-test",
          choices: [{
            finish_reason: "tool_calls",
            message: {
              content: "",
              tool_calls: [{id: "call-1", function: {name: "lookup", arguments: "{\"q\":\"paris\"}"}}],
            },
          }],
          usage: {prompt_tokens: 12, completion_tokens: 4, prompt_tokens_details: {cached_tokens: 2}},
        })
      }) as any,
    })
    const response = await provider.chat({
      model: "gpt-test",
      messages: [{role: "user", content: "salut"}],
      tools: [{name: "lookup", inputSchema: {type: "object"}}],
    })
    expect(response.content).toBe("")
    expect(response.finishReason).toBe("tool_calls")
    expect(response.toolCalls?.[0]).toMatchObject({name: "lookup", arguments: {q: "paris"}})
    expect(response.usage.inputTokens).toBe(12)
    expect(response.usage.cacheReadTokens).toBe(2)
  })

  it("maps embeddings", async () => {
    const provider = new HttpProvider({
      kind: "openai",
      baseUrl: "https://api.example.com/v1",
      apiKey: "test-key",
      fetchImpl: (async () => jsonResponse({model: "embed", data: [{embedding: [0.1, 0.2]}], usage: {prompt_tokens: 3}})) as any,
    })
    const response = await provider.embed({model: "embed", input: ["a", "b"]})
    expect(response.dimensions).toBe(2)
    expect(response.usage.inputTokens).toBe(3)
  })

  it("maps Anthropic messages and tool use", async () => {
    const provider = new HttpProvider({
      kind: "anthropic",
      baseUrl: "https://api.anthropic.com/v1",
      apiKey: "test-key",
      fetchImpl: (async () => jsonResponse({
        id: "msg-1",
        model: "claude-test",
        content: [{type: "text", text: "bonjour"}, {type: "tool_use", id: "t1", name: "lookup", input: {q: "x"}}],
        stop_reason: "tool_use",
        usage: {input_tokens: 5, output_tokens: 3},
      })) as any,
    })
    const response = await provider.chat({
      model: "claude-test",
      messages: [{role: "system", content: "sys"}, {role: "user", content: "salut"}],
    })
    expect(response.content).toBe("bonjour")
    expect(response.finishReason).toBe("tool_calls")
    expect(response.toolCalls?.[0].name).toBe("lookup")
  })

  it("classifies retryable and permanent provider errors", async () => {
    const provider = new HttpProvider({
      kind: "openai",
      baseUrl: "https://api.example.com/v1",
      apiKey: "test-key",
      fetchImpl: (async () => jsonResponse({error: {message: "rate limited"}}, 429)) as any,
    })
    try {
      await provider.chat({model: "x", messages: [{role: "user", content: "x"}]})
      throw new Error("should have thrown")
    } catch (error) {
      expect(isAiError(error)).toBe(true)
      if (isAiError(error)) {
        expect(error.code).toBe("AI-2003_PROVIDER_RATE_LIMITED")
        expect(error.retryable).toBe(true)
      }
    }
    const permanent = classifyProviderError(401, {})
    expect(permanent.code).toBe("AI-2004_PROVIDER_AUTH_FAILED")
    expect(permanent.retryable).toBe(false)
    expect(classifyProviderError(400, {error: {message: "content filter"}}).code).toBe("AI-2005_PROVIDER_CONTENT_FILTERED")
  })
})

describe("provider registry", () => {
  it("retries a retryable fake failure and exposes health", async () => {
    const config = resolveAiConfig({defaultProvider: "fake", provider: {kind: "fake"}})
    const registry = new ProviderRegistry(config, undefined, {fake: {failTimes: 1}})
    const response = await registry.invoke("fake", "chat", adapter => adapter.chat({
      model: "fake-chat",
      messages: [{role: "user", content: "bonjour"}],
    }))
    expect(response.content).toContain("Bonjour")
    expect((await registry.health("fake")).status).toBe("healthy")
  })

  it("does not retry a permanent fake error", async () => {
    const config = resolveAiConfig({defaultProvider: "fake", provider: {kind: "fake"}})
    const registry = new ProviderRegistry(config, undefined, {fake: {failTimes: 1, error: {code: "AI-2005_PROVIDER_CONTENT_FILTERED", status: 422, retryable: false}}})
    await expect(registry.invoke("fake", "chat", adapter => adapter.chat({
      model: "fake-chat",
      messages: [{role: "user", content: "x"}],
    }))).rejects.toMatchObject({code: "AI-2005_PROVIDER_CONTENT_FILTERED"})
  })
})
