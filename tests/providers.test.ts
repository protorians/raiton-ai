import "reflect-metadata"
import {describe, expect, it} from "bun:test"
import {AzureProvider, HttpProvider, classifyProviderError} from "../source/providers/http.ts"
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

  it("uses provider-native auth headers and never puts secrets in the URL", async () => {
    const google = new HttpProvider({
      kind: "google",
      baseUrl: "https://generativelanguage.googleapis.com/v1beta",
      apiKey: "google-key",
      fetchImpl: (async (url: any, init: any) => {
        expect(String(url)).not.toContain("key=")
        expect((init.headers as any)["x-goog-api-key"]).toBe("google-key")
        return jsonResponse({
          candidates: [{content: {parts: [{text: "ok"}]}, finishReason: "STOP"}],
          usageMetadata: {promptTokenCount: 1, candidatesTokenCount: 1},
        })
      }) as any,
    })
    const response = await google.chat({model: "gemini-test", messages: [{role: "user", content: "salut"}]})
    expect(response.content).toBe("ok")

    const anthropic = new HttpProvider({
      kind: "anthropic",
      baseUrl: "https://api.anthropic.com/v1",
      apiKey: "anthropic-key",
      fetchImpl: (async (_url: any, init: any) => {
        expect((init.headers as any)["x-api-key"]).toBe("anthropic-key")
        expect((init.headers as any).authorization).toBeUndefined()
        return jsonResponse({content: [{type: "text", text: "ok"}], usage: {input_tokens: 1, output_tokens: 1}})
      }) as any,
    })
    await anthropic.chat({model: "claude-test", messages: [{role: "user", content: "salut"}]})
  })

  it("transcribes with multipart and synthesizes binary audio", async () => {
    const transcriber = new HttpProvider({
      kind: "openai",
      baseUrl: "https://api.example.com/v1",
      apiKey: "test-key",
      fetchImpl: (async (url: any, init: any) => {
        expect(String(url)).toBe("https://api.example.com/v1/audio/transcriptions")
        expect((init.headers as any).authorization).toBe("Bearer test-key")
        const form = init.body as FormData
        expect(form).toBeInstanceOf(FormData)
        expect(form.get("model")).toBe("whisper-1")
        return jsonResponse({
          text: "bonjour",
          language: "fr",
          duration: 1.5,
          segments: [{start: 0, end: 1.5, text: "bonjour"}],
        })
      }) as any,
    })
    const transcription = await transcriber.transcribe({
      model: "whisper-1",
      audio: {base64: Buffer.from("audio").toString("base64")},
      language: "fr",
      timestamps: true,
    })
    expect(transcription.text).toBe("bonjour")
    expect(transcription.usage.units).toBe(1.5)
    expect(transcription.segments?.[0]).toMatchObject({start: 0, end: 1.5, text: "bonjour"})

    const speaker = new HttpProvider({
      kind: "openai",
      baseUrl: "https://api.example.com/v1",
      apiKey: "test-key",
      fetchImpl: (async (_url: any, init: any) => {
        const body = JSON.parse(String(init.body))
        expect(body.input).toBe("bonjour")
        return new Response(new Uint8Array([1, 2, 3]), {status: 200, headers: {"content-type": "audio/mpeg"}})
      }) as any,
    })
    const speech = await speaker.speech({model: "tts-1", text: "bonjour", voice: "alloy"})
    expect(speech.audio.contentType).toBe("audio/mpeg")
    expect(Buffer.from(speech.audio.base64!, "base64")).toEqual(Buffer.from([1, 2, 3]))
    expect(speech.usage.units).toBe("bonjour".length)
  })

  it("maps Azure, Mistral rerank and Google embeddings", async () => {
    const azure = new AzureProvider({
      kind: "azure",
      baseUrl: "https://example.openai.azure.com/openai/deployments/test",
      apiKey: "azure-key",
      apiVersion: "2024-10-21",
      fetchImpl: (async (url: any, init: any) => {
        expect(String(url)).toContain("api-version=2024-10-21")
        expect((init.headers as any)["api-key"]).toBe("azure-key")
        expect((init.headers as any).authorization).toBeUndefined()
        return jsonResponse({choices: [{message: {content: "ok"}, finish_reason: "stop"}], usage: {prompt_tokens: 1, completion_tokens: 1}})
      }) as any,
    })
    const azureResponse = await azure.chat({model: "gpt", messages: [{role: "user", content: "salut"}]})
    expect(azureResponse.content).toBe("ok")

    const mistral = new HttpProvider({
      kind: "mistral",
      baseUrl: "https://api.mistral.ai/v1",
      apiKey: "mistral-key",
      fetchImpl: (async (url: any, init: any) => {
        expect(String(url)).toBe("https://api.mistral.ai/v1/rerank")
        const body = JSON.parse(String(init.body))
        expect(body.query).toBe("capitale")
        return jsonResponse({model: "rerank", data: [{index: 1, relevance_score: 0.9}, {index: 0, relevance_score: 0.2}]})
      }) as any,
    })
    const reranked = await mistral.rerank({model: "rerank", query: "capitale", documents: ["Lyon", "Paris"]})
    expect(reranked.results[0]).toMatchObject({index: 1, score: 0.9, document: "Paris"})

    const google = new HttpProvider({
      kind: "google",
      baseUrl: "https://generativelanguage.googleapis.com/v1beta",
      apiKey: "google-key",
      fetchImpl: (async (url: any) => {
        expect(String(url)).toContain(":embedContent")
        return jsonResponse({embedding: {values: [0.1, 0.2]}})
      }) as any,
    })
    const embedding = await google.embed({model: "text-embedding-004", input: "bonjour"})
    expect(embedding.dimensions).toBe(2)
    expect(embedding.embeddings[0]).toEqual([0.1, 0.2])
  })

  it("does not send an auth header to a keyless local Ollama provider", async () => {
    const ollama = new HttpProvider({
      kind: "ollama",
      baseUrl: "http://localhost:11434/v1",
      fetchImpl: (async (_url: any, init: any) => {
        expect((init.headers as any).authorization).toBeUndefined()
        return jsonResponse({choices: [{message: {content: "local"}, finish_reason: "stop"}], usage: {prompt_tokens: 1, completion_tokens: 1}})
      }) as any,
    })
    const response = await ollama.chat({model: "llama3.1", messages: [{role: "user", content: "salut"}]})
    expect(response.content).toBe("local")
  })

  it("detects a 200 error envelope and refuses to follow redirects", async () => {
    const errorEnvelope = new HttpProvider({
      kind: "openai",
      baseUrl: "https://api.example.com/v1",
      apiKey: "k",
      fetchImpl: (async () => jsonResponse({error: {code: "invalid_request", type: "invalid_request_error"}})) as any,
    })
    await expect(errorEnvelope.chat({model: "x", messages: [{role: "user", content: "x"}]})).rejects.toMatchObject({
      code: "AI-2006_PROVIDER_BAD_RESPONSE",
    })

    const redirect = new HttpProvider({
      kind: "openai",
      baseUrl: "https://api.example.com/v1",
      apiKey: "k",
      fetchImpl: (async () => new Response("", {status: 302, headers: {location: "https://evil.example"}})) as any,
    })
    await expect(redirect.chat({model: "x", messages: [{role: "user", content: "x"}]})).rejects.toMatchObject({
      code: "AI-2012_SSRF_BLOCKED",
    })
  })

  it("preserves Retry-After on a 429", async () => {
    const provider = new HttpProvider({
      kind: "openai",
      baseUrl: "https://api.example.com/v1",
      apiKey: "k",
      fetchImpl: (async () => new Response(JSON.stringify({error: {message: "rate limited"}}), {
        status: 429,
        headers: {"content-type": "application/json", "retry-after": "2"},
      })) as any,
    })
    try {
      await provider.chat({model: "x", messages: [{role: "user", content: "x"}]})
      throw new Error("should have thrown")
    } catch (error: any) {
      expect(error.code).toBe("AI-2003_PROVIDER_RATE_LIMITED")
      expect(error.details.retryAfterSeconds).toBe(2)
    }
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
