import type {
  ChatRequest,
  ChatResponse,
  EmbeddingRequest,
  EmbeddingResponse,
  ImageRequest,
  ImageResponse,
  ModerationRequest,
  ModerationResponse,
  ProviderAdapter,
  ProviderCapabilities,
  ProviderHealthReport,
  ProviderKind,
  ProviderToolCall,
  RerankRequest,
  RerankResponse,
  SpeechRequest,
  SpeechResponse,
  StreamEvent,
  TranscriptionRequest,
  TranscriptionResponse,
} from "../types.ts"
import {AiError, AI_ERRORS} from "../errors.ts"
import {estimateMessagesTokens, estimateTokens} from "../utils/tokens.ts"

export interface HttpProviderOptions {
  kind: ProviderKind
  name?: string
  baseUrl: string
  apiKey?: string
  apiKeyEnv?: string
  headers?: Record<string, string>
  timeoutMs?: number
  region?: string
  apiVersion?: string
  residency?: string
  fetchImpl?: typeof fetch
}

const CAPS: Record<string, ProviderCapabilities> = {
  openai: {chat: true, embed: true, rerank: false, image: true, transcribe: true, speech: true, moderate: true, vision: true, tools: true, structuredOutputs: true, streaming: true},
  mistral: {chat: true, embed: true, rerank: false, image: false, transcribe: false, speech: false, moderate: true, vision: false, tools: true, structuredOutputs: true, streaming: true},
  azure: {chat: true, embed: true, rerank: false, image: true, transcribe: true, speech: true, moderate: true, vision: true, tools: true, structuredOutputs: true, streaming: true},
  ollama: {chat: true, embed: true, rerank: false, image: false, transcribe: false, speech: false, moderate: false, vision: true, tools: true, structuredOutputs: true, streaming: true},
  "openai-compatible": {chat: true, embed: true, rerank: false, image: false, transcribe: false, speech: false, moderate: false, vision: true, tools: true, structuredOutputs: true, streaming: true},
  anthropic: {chat: true, embed: false, rerank: false, image: false, transcribe: false, speech: false, moderate: false, vision: true, tools: true, structuredOutputs: true, streaming: true},
  google: {chat: true, embed: true, rerank: false, image: false, transcribe: false, speech: false, moderate: false, vision: true, tools: true, structuredOutputs: true, streaming: true},
  bedrock: {chat: true, embed: false, rerank: false, image: false, transcribe: false, speech: false, moderate: false, vision: false, tools: true, structuredOutputs: true, streaming: true},
  fake: {chat: true, embed: true, rerank: true, image: true, transcribe: true, speech: true, moderate: true, vision: true, tools: true, structuredOutputs: true, streaming: true},
}

export function providerCapabilities(kind: ProviderKind): ProviderCapabilities {
  return CAPS[kind] ?? CAPS["openai-compatible"]
}

function classify(status: number, body: unknown): AiError {
  const text = typeof body === "string" ? body : JSON.stringify(body ?? "")
  if (status === 401 || status === 403) return new AiError(AI_ERRORS.PROVIDER_AUTH_FAILED, {status})
  if (status === 429) return new AiError(AI_ERRORS.PROVIDER_RATE_LIMITED, {status})
  if (status === 408 || status === 504) return new AiError(AI_ERRORS.PROVIDER_TIMEOUT, {status})
  if (status === 400 && /content[_ ]?filter|safety|policy/i.test(text)) {
    return new AiError(AI_ERRORS.PROVIDER_CONTENT_FILTERED, {status})
  }
  if (status >= 500) return new AiError(AI_ERRORS.PROVIDER_UNAVAILABLE, {status})
  if (status >= 400) return new AiError(AI_ERRORS.PROVIDER_BAD_RESPONSE, {status})
  return new AiError(AI_ERRORS.PROVIDER_BAD_RESPONSE, {status})
}

async function readBody(response: Response): Promise<unknown> {
  const text = await response.text()
  if (!text) return {}
  try {
    return JSON.parse(text)
  } catch {
    return text
  }
}

function authorizationHeader(options: HttpProviderOptions): Record<string, string> {
  const key = options.apiKey ?? (options.apiKeyEnv ? process.env[options.apiKeyEnv] : undefined)
  if (!key) return {}
  return {authorization: `Bearer ${key}`}
}

function joinUrl(base: string, path: string): string {
  return `${base.replace(/\/$/, "")}/${path.replace(/^\//, "")}`
}

function openAiMessages(request: ChatRequest): any[] {
  return request.messages.map(message => {
    if (message.role === "tool") {
      return {role: "tool", content: message.content, tool_call_id: message.toolCallId}
    }
    const base: any = {role: message.role, content: message.content}
    if (message.name) base.name = message.name
    return base
  })
}

function openAiTools(request: ChatRequest): any[] | undefined {
  if (!request.tools?.length) return undefined
  return request.tools.map(tool => ({
    type: "function",
    function: {
      name: tool.name,
      description: tool.description,
      parameters: tool.inputSchema,
      ...(tool.strict ? {strict: true} : {}),
    },
  }))
}

function openAiToolChoice(choice: ChatRequest["toolChoice"]): unknown {
  if (!choice) return undefined
  if (typeof choice === "string") return choice
  return {type: "function", function: {name: choice.name}}
}

function parseOpenAiResponse(body: any, model: string): ChatResponse {
  const choice = body?.choices?.[0] ?? {}
  const message = choice.message ?? {}
  const toolCalls: ProviderToolCall[] = (message.tool_calls ?? []).map((call: any) => ({
    id: call.id ?? crypto.randomUUID(),
    name: call.function?.name ?? "",
    arguments: safeJson(call.function?.arguments),
  }))
  const usage = body?.usage ?? {}
  return {
    id: body?.id ?? crypto.randomUUID(),
    model: body?.model ?? model,
    content: typeof message.content === "string" ? message.content : JSON.stringify(message.content ?? ""),
    finishReason: normaliseFinish(choice.finish_reason),
    toolCalls: toolCalls.length ? toolCalls : undefined,
    usage: {
      inputTokens: usage.prompt_tokens ?? estimateMessagesTokens([]),
      outputTokens: usage.completion_tokens ?? 0,
      cacheReadTokens: usage.prompt_tokens_details?.cached_tokens ?? 0,
      reasoningTokens: usage.completion_tokens_details?.reasoning_tokens ?? 0,
    },
    raw: body,
  }
}

function safeJson(value: unknown): Record<string, unknown> | string {
  if (value && typeof value === "object") return value as Record<string, unknown>
  if (typeof value !== "string") return {}
  try {
    return JSON.parse(value)
  } catch {
    return value
  }
}

function normaliseFinish(reason: string | null | undefined): ChatResponse["finishReason"] {
  if (reason === "length") return "length"
  if (reason === "tool_calls" || reason === "function_call") return "tool_calls"
  if (reason === "content_filter") return "content_filter"
  if (reason === "error") return "error"
  return "stop"
}

export class HttpProvider implements ProviderAdapter {
  readonly kind: ProviderKind
  readonly name: string
  readonly capabilities: ProviderCapabilities
  readonly residency: string
  protected readonly options: HttpProviderOptions

  constructor(options: HttpProviderOptions) {
    this.options = options
    this.kind = options.kind
    this.name = options.name ?? options.kind
    this.capabilities = providerCapabilities(options.kind)
    this.residency = options.residency ?? "unknown"
  }

  protected async request(path: string, init: RequestInit = {}): Promise<any> {
    const fetcher = this.options.fetchImpl ?? fetch
    const controller = new AbortController()
    const timeout = setTimeout(() => controller.abort(), this.options.timeoutMs ?? 30_000)
    try {
      const response = await fetcher(joinUrl(this.options.baseUrl, path), {
        ...init,
        headers: {
          "content-type": "application/json",
          ...authorizationHeader(this.options),
          ...(this.options.headers ?? {}),
          ...(init.headers as Record<string, string> ?? {}),
        },
        signal: controller.signal,
      })
      const body = await readBody(response)
      if (response.status >= 400) {
        throw classify(response.status, body)
      }
      return body
    } catch (error: any) {
      if (error?.name === "AbortError") throw new AiError(AI_ERRORS.PROVIDER_TIMEOUT)
      throw error
    } finally {
      clearTimeout(timeout)
    }
  }

  async chat(request: ChatRequest): Promise<ChatResponse> {
    if (this.kind === "anthropic") return this.anthropicChat(request)
    if (this.kind === "google") return this.googleChat(request)
    if (this.kind === "bedrock") return this.bedrockChat(request)
    const body = await this.request("/chat/completions", {
      method: "POST",
      body: JSON.stringify({
        model: request.model,
        messages: openAiMessages(request),
        temperature: request.temperature,
        max_tokens: request.maxTokens,
        top_p: request.topP,
        stop: request.stop,
        seed: request.seed,
        tools: openAiTools(request),
        tool_choice: openAiToolChoice(request.toolChoice),
        response_format: request.responseSchema
          ? {type: "json_schema", json_schema: {name: "output", strict: true, schema: request.responseSchema}}
          : undefined,
        stream: false,
      }),
    })
    return parseOpenAiResponse(body, request.model)
  }

  async *stream(request: ChatRequest): AsyncIterable<StreamEvent> {
    // Anthropic and Google expose different streaming envelopes; the gateway
    // falls back to replaying a complete response as typed deltas when the
    // adapter does not implement native streaming.
    if (this.kind === "anthropic" || this.kind === "google" || this.kind === "bedrock") {
      const response = await this.chat(request)
      let index = 0
      yield {id: `${index++}`, type: "start", data: {model: response.model, provider: this.name}}
      for (const chunk of response.content.match(/.{1,20}/gs) ?? [response.content]) {
        yield {id: `${index++}`, type: "delta", data: {content: chunk}}
      }
      for (const call of response.toolCalls ?? []) yield {id: `${index++}`, type: "tool_call_delta", data: {toolCall: call}}
      yield {id: `${index++}`, type: "usage", data: response.usage as unknown as Record<string, unknown>}
      yield {id: `${index++}`, type: "end", data: {finishReason: response.finishReason}}
      return
    }
    const fetcher = this.options.fetchImpl ?? fetch
    const response = await fetcher(joinUrl(this.options.baseUrl, "/chat/completions"), {
      method: "POST",
      headers: {"content-type": "application/json", ...authorizationHeader(this.options), ...(this.options.headers ?? {})},
      body: JSON.stringify({
        model: request.model,
        messages: openAiMessages(request),
        temperature: request.temperature,
        max_tokens: request.maxTokens,
        tools: openAiTools(request),
        tool_choice: openAiToolChoice(request.toolChoice),
        stream: true,
        stream_options: {include_usage: true},
      }),
    })
    if (!response.ok || !response.body) {
      throw classify(response.status, await readBody(response))
    }
    let index = 0
    let buffer = ""
    const decoder = new TextDecoder()
    yield {id: `${index++}`, type: "start", data: {model: request.model, provider: this.name}}
    for await (const chunk of response.body as unknown as AsyncIterable<Uint8Array>) {
      buffer += decoder.decode(chunk, {stream: true})
      const lines = buffer.split("\n")
      buffer = lines.pop() ?? ""
      for (const line of lines) {
        const trimmed = line.trim()
        if (!trimmed.startsWith("data:")) continue
        const payload = trimmed.slice(5).trim()
        if (!payload || payload === "[DONE]") continue
        let parsed: any
        try {
          parsed = JSON.parse(payload)
        } catch {
          continue
        }
        if (parsed.usage) {
          yield {id: `${index++}`, type: "usage", data: parsed.usage}
        }
        const delta = parsed.choices?.[0]?.delta ?? {}
        if (delta.content) yield {id: `${index++}`, type: "delta", data: {content: delta.content}}
        for (const call of delta.tool_calls ?? []) {
          yield {id: `${index++}`, type: "tool_call_delta", data: {toolCall: {id: call.id, name: call.function?.name, arguments: call.function?.arguments}}}
        }
        if (parsed.choices?.[0]?.finish_reason) {
          yield {id: `${index++}`, type: "end", data: {finishReason: normaliseFinish(parsed.choices[0].finish_reason)}}
        }
      }
    }
  }

  async embed(request: EmbeddingRequest): Promise<EmbeddingResponse> {
    const inputs = Array.isArray(request.input) ? request.input : [request.input]
    const body = await this.request("/embeddings", {
      method: "POST",
      body: JSON.stringify({
        model: request.model,
        input: inputs,
        dimensions: request.dimensions,
        encoding_format: "float",
      }),
    })
    const embeddings: number[][] = (body.data ?? []).map((item: any) => item.embedding ?? [])
    return {
      model: body.model ?? request.model,
      embeddings,
      dimensions: embeddings[0]?.length ?? 0,
      normalized: request.normalize !== false,
      usage: {inputTokens: body.usage?.prompt_tokens ?? inputs.reduce((total, input) => total + estimateTokens(input), 0), outputTokens: 0},
    }
  }

  async image(request: ImageRequest): Promise<ImageResponse> {
    const body = await this.request("/images/generations", {
      method: "POST",
      body: JSON.stringify({model: request.model, prompt: request.prompt, size: request.size, quality: request.quality, n: request.n ?? 1, response_format: "b64_json"}),
    })
    return {
      model: request.model,
      images: (body.data ?? []).map((item: any) => ({base64: item.b64_json, url: item.url, contentType: "image/png"})),
      usage: {inputTokens: 0, outputTokens: 0, units: request.n ?? 1},
      generated: true,
    }
  }

  async transcribe(request: TranscriptionRequest): Promise<TranscriptionResponse> {
    // Audio payloads must be referenced rather than embedded in JSON logs.
    throw new AiError(AI_ERRORS.MODEL_CAPABILITY_UNSUPPORTED, {
      provider: this.name,
      capability: "transcribe",
      hint: "Fournissez un adaptateur média dédié (multipart) pour ce fournisseur.",
    })
  }

  async speech(request: SpeechRequest): Promise<SpeechResponse> {
    throw new AiError(AI_ERRORS.MODEL_CAPABILITY_UNSUPPORTED, {
      provider: this.name,
      capability: "speech",
      hint: "Fournissez un adaptateur média dédié (binaire) pour ce fournisseur.",
    })
  }

  async moderate(request: ModerationRequest): Promise<ModerationResponse> {
    const body = await this.request("/moderations", {
      method: "POST",
      body: JSON.stringify({model: request.model, input: request.input}),
    })
    const result = body.results?.[0] ?? {}
    return {
      model: body.model ?? request.model,
      flagged: Boolean(result.flagged),
      categories: result.categories ?? {},
      scores: result.category_scores ?? {},
      usage: {inputTokens: body.usage?.prompt_tokens ?? 0, outputTokens: 0},
    }
  }

  async health(): Promise<ProviderHealthReport> {
    const started = Date.now()
    try {
      const fetcher = this.options.fetchImpl ?? fetch
      await fetcher(joinUrl(this.options.baseUrl, "/models"), {
        headers: {...authorizationHeader(this.options), ...(this.options.headers ?? {})},
        signal: AbortSignal.timeout(Math.min(this.options.timeoutMs ?? 5_000, 5_000)),
      })
      return {status: "healthy", latencyMs: Date.now() - started}
    } catch (error: any) {
      return {status: "unhealthy", latencyMs: Date.now() - started, message: String(error?.message ?? error)}
    }
  }

  // Provider-specific mappings ------------------------------------------------

  private async anthropicChat(request: ChatRequest): Promise<ChatResponse> {
    const system = request.messages.filter(message => message.role === "system").map(message => message.content).join("\n\n")
    const messages = request.messages.filter(message => message.role !== "system").map(message => ({
      role: message.role === "assistant" ? "assistant" : "user",
      content: message.content,
    }))
    const body = await this.request("/messages", {
      method: "POST",
      headers: {"anthropic-version": "2023-06-01", "x-api-key": this.options.apiKey ?? process.env[this.options.apiKeyEnv ?? ""] ?? ""},
      body: JSON.stringify({
        model: request.model,
        system: system || undefined,
        messages,
        max_tokens: request.maxTokens ?? 1024,
        temperature: request.temperature,
        tools: request.tools?.map(tool => ({name: tool.name, description: tool.description, input_schema: tool.inputSchema})),
      }),
    })
    const content = (body.content ?? []).filter((block: any) => block.type === "text").map((block: any) => block.text).join("")
    const toolCalls: ProviderToolCall[] = (body.content ?? [])
      .filter((block: any) => block.type === "tool_use")
      .map((block: any) => ({id: block.id, name: block.name, arguments: block.input ?? {}}))
    return {
      id: body.id ?? crypto.randomUUID(),
      model: body.model ?? request.model,
      content,
      finishReason: body.stop_reason === "tool_use" ? "tool_calls" : body.stop_reason === "max_tokens" ? "length" : "stop",
      toolCalls: toolCalls.length ? toolCalls : undefined,
      usage: {inputTokens: body.usage?.input_tokens ?? 0, outputTokens: body.usage?.output_tokens ?? 0, cacheReadTokens: body.usage?.cache_read_input_tokens ?? 0},
      raw: body,
    }
  }

  private async googleChat(request: ChatRequest): Promise<ChatResponse> {
    const system = request.messages.filter(message => message.role === "system").map(message => message.content).join("\n\n")
    const contents = request.messages.filter(message => message.role !== "system").map(message => ({
      role: message.role === "assistant" ? "model" : "user",
      parts: [{text: message.content}],
    }))
    const body = await this.request(`/models/${encodeURIComponent(request.model)}:generateContent?key=${encodeURIComponent(this.options.apiKey ?? process.env[this.options.apiKeyEnv ?? ""] ?? "")}`, {
      method: "POST",
      body: JSON.stringify({
        systemInstruction: system ? {parts: [{text: system}]} : undefined,
        contents,
        generationConfig: {
          temperature: request.temperature,
          maxOutputTokens: request.maxTokens,
          responseMimeType: request.responseSchema ? "application/json" : undefined,
          responseSchema: request.responseSchema,
        },
        tools: request.tools?.length ? [{functionDeclarations: request.tools.map(tool => ({name: tool.name, description: tool.description, parameters: tool.inputSchema}))}] : undefined,
      }),
    })
    const candidate = body.candidates?.[0] ?? {}
    const parts = candidate.content?.parts ?? []
    const content = parts.filter((part: any) => typeof part.text === "string").map((part: any) => part.text).join("")
    const toolCalls: ProviderToolCall[] = parts
      .filter((part: any) => part.functionCall)
      .map((part: any) => ({id: crypto.randomUUID(), name: part.functionCall.name, arguments: part.functionCall.args ?? {}}))
    return {
      id: crypto.randomUUID(),
      model: body.modelVersion ?? request.model,
      content,
      finishReason: candidate.finishReason === "MAX_TOKENS" ? "length" : toolCalls.length ? "tool_calls" : candidate.finishReason === "SAFETY" ? "content_filter" : "stop",
      toolCalls: toolCalls.length ? toolCalls : undefined,
      usage: {
        inputTokens: body.usageMetadata?.promptTokenCount ?? 0,
        outputTokens: body.usageMetadata?.candidatesTokenCount ?? 0,
        cacheReadTokens: body.usageMetadata?.cachedContentTokenCount ?? 0,
      },
      raw: body,
    }
  }

  private async bedrockChat(request: ChatRequest): Promise<ChatResponse> {
    // Bedrock's Anthropic-compatible invoke body. AWS SigV4 signing is expected
    // from the host adapter; the gateway only consumes the normalised result.
    const body = await this.request(`/model/${encodeURIComponent(request.model)}/invoke`, {
      method: "POST",
      body: JSON.stringify({
        anthropic_version: "bedrock-2023-05-31",
        max_tokens: request.maxTokens ?? 1024,
        messages: request.messages.filter(message => message.role !== "system").map(message => ({
          role: message.role === "assistant" ? "assistant" : "user",
          content: message.content,
        })),
        system: request.messages.filter(message => message.role === "system").map(message => message.content).join("\n\n") || undefined,
      }),
    })
    const content = (body.content ?? []).filter((block: any) => block.type === "text").map((block: any) => block.text).join("")
    return {
      id: body.id ?? crypto.randomUUID(),
      model: request.model,
      content,
      finishReason: body.stop_reason === "tool_use" ? "tool_calls" : body.stop_reason === "max_tokens" ? "length" : "stop",
      usage: {inputTokens: body.usage?.input_tokens ?? 0, outputTokens: body.usage?.output_tokens ?? 0},
      raw: body,
    }
  }
}

/** OpenAI-compatible adapter, also used for Azure (with api-version). */
export class AzureProvider extends HttpProvider {
  constructor(options: HttpProviderOptions) {
    super({...options, kind: "azure"})
  }

  protected override async request(path: string, init: RequestInit = {}): Promise<any> {
    const version = this.options.apiVersion ?? "2024-10-21"
    const separator = path.includes("?") ? "&" : "?"
    return super.request(`${path}${separator}api-version=${encodeURIComponent(version)}`, init)
  }
}

export {classify as classifyProviderError}
