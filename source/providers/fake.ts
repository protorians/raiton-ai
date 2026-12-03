import type {
  ChatRequest,
  ChatResponse,
  EmbeddingRequest,
  EmbeddingResponse,
  FakeProviderOptions,
  FakeScriptStep,
  ImageRequest,
  ImageResponse,
  ModerationRequest,
  ModerationResponse,
  ProviderAdapter,
  ProviderCapabilities,
  ProviderHealthReport,
  RerankRequest,
  RerankResponse,
  SpeechRequest,
  SpeechResponse,
  StreamEvent,
  TranscriptionRequest,
  TranscriptionResponse,
} from "../types.ts"
import {estimateMessagesTokens, estimateTokens} from "../utils/tokens.ts"
import {AI_ERRORS, AiError, errorFor} from "../errors.ts"
import {sha256} from "../utils/crypto.ts"

const PROVIDER_CAPABILITIES: ProviderCapabilities = {
  chat: true,
  embed: true,
  rerank: true,
  image: true,
  transcribe: true,
  speech: true,
  moderate: true,
  vision: true,
  tools: true,
  structuredOutputs: true,
  streaming: true,
}

const TEXT = "Ceci est une réponse déterministe du fournisseur fake. Aucune requête réseau n'a été émise."

function hashVector(text: string, dimensions: number): number[] {
  const vector: number[] = []
  const digest = sha256(text)
  for (let index = 0; index < dimensions; index += 1) {
    const slice = digest.slice((index * 4) % 60, ((index * 4) % 60) + 4)
    const value = parseInt(slice, 16) / 0xffff - 0.5
    vector.push(value)
  }
  return vector
}

function normalize(vector: number[]): number[] {
  const norm = Math.sqrt(vector.reduce((total, value) => total + value * value, 0)) || 1
  return vector.map(value => value / norm)
}

function summarise(request: ChatRequest): string {
  const last = [...request.messages].reverse().find(message => message.role === "user")
  const input = last?.content?.trim() ?? ""
  if (!input) return TEXT
  if (request.responseSchema) {
    return JSON.stringify({"summary": input.length > 160 ? `${input.slice(0, 157)}...` : input})
  }
  if (/\br[ée]sum/i.test(input)) {
    const sentence = input.split(/[.!?]\s/)[0] ?? input
    return `Résumé : ${sentence.slice(0, 160)}${sentence.length > 160 ? "..." : ""} (fake).`
  }
  if (/\bbonjour\b/i.test(input)) return "Bonjour ! Réponse déterministe du fournisseur fake."
  return `${TEXT} Entrée reçue : ${input.slice(0, 120)}${input.length > 120 ? "..." : ""}`
}

/**
 * Deterministic offline provider. It is the mandatory onboarding and CI
 * provider: no key, no network, stable output, injectable latency and errors.
 */
export class FakeProvider implements ProviderAdapter {
  readonly kind = "fake" as const
  readonly name: string
  readonly capabilities: ProviderCapabilities = PROVIDER_CAPABILITIES
  readonly residency = "local"
  private calls = 0
  private failures = 0

  constructor(
    readonly options: FakeProviderOptions = {},
    name = "fake",
  ) {
    this.name = name
  }

  private stepCall(): FakeScriptStep | null {
    this.calls += 1
    if (this.options.failTimes && this.failures < this.options.failTimes) {
      this.failures += 1
      throw this.fakeError(this.options.error?.code ?? "AI-2001_PROVIDER_UNAVAILABLE", this.options.error)
    }
    if (!this.options.script?.length) return null
    const index = Math.min(this.calls - 1, this.options.script.length - 1)
    const step = this.options.script[index]
    if (step.error) {
      throw this.fakeError(step.error.code, step.error)
    }
    return step
  }

  private fakeError(code: string, override?: {status?: number; retryable?: boolean}): AiError {
    const definition = errorFor(code)
    return new AiError({
      ...definition,
      message: `Fake provider injected error ${code}`,
      status: override?.status ?? definition.status,
      retryable: override?.retryable ?? definition.retryable,
      remediation: definition.remediation,
      docsUrl: definition.docsUrl,
    })
  }

  private async delay(ms?: number, signal?: AbortSignal): Promise<void> {
    const total = ms ?? this.options.latencyMs ?? 0
    if (total <= 0) {
      if (signal?.aborted) throw new AiError(AI_ERRORS.STREAM_CANCELLED)
      return
    }
    await new Promise<void>((resolve, reject) => {
      if (signal?.aborted) {
        reject(new AiError(AI_ERRORS.STREAM_CANCELLED))
        return
      }
      const timer = setTimeout(() => {
        signal?.removeEventListener("abort", onAbort)
        resolve()
      }, total)
      const onAbort = () => {
        clearTimeout(timer)
        reject(new AiError(AI_ERRORS.STREAM_CANCELLED))
      }
      signal?.addEventListener("abort", onAbort, {once: true})
    })
  }

  async chat(request: ChatRequest): Promise<ChatResponse> {
    const step = this.stepCall()
    await this.delay(step?.delayMs, request.signal)
    const model = request.model || this.options.model || "fake-chat"
    const content = step?.content ?? summarise(request)
    const toolCalls = step?.toolCalls ?? []
    const inputTokens = estimateMessagesTokens(request.messages)
    const outputTokens = estimateTokens(content) + toolCalls.length * 8
    return {
      id: `fake_${sha256(JSON.stringify(request)).slice(0, 16)}`,
      model,
      content,
      finishReason: step?.finishReason ?? (toolCalls.length ? "tool_calls" : "stop"),
      toolCalls,
      usage: {inputTokens, outputTokens},
      raw: {provider: "fake", deterministic: true},
    }
  }

  async *stream(request: ChatRequest): AsyncIterable<StreamEvent> {
    const response = await this.chat({...request, stream: true})
    let index = 0
    yield {id: `${index++}`, type: "start", data: {model: response.model, provider: this.name}}
    for (const chunk of response.content.match(/.{1,12}/gs) ?? [response.content]) {
      await this.delay(Math.min(this.options.latencyMs ?? 0, 10), request.signal)
      if (request.signal?.aborted) throw new AiError(AI_ERRORS.STREAM_CANCELLED)
      yield {id: `${index++}`, type: "delta", data: {content: chunk}}
    }
    if (response.toolCalls?.length) {
      for (const call of response.toolCalls) {
        yield {id: `${index++}`, type: "tool_call_delta", data: {toolCall: call}}
      }
    }
    yield {id: `${index++}`, type: "usage", data: response.usage as unknown as Record<string, unknown>}
    yield {id: `${index++}`, type: "end", data: {finishReason: response.finishReason}}
  }

  async embed(request: EmbeddingRequest): Promise<EmbeddingResponse> {
    const step = this.stepCall()
    await this.delay(step?.delayMs)
    const inputs = Array.isArray(request.input) ? request.input : [request.input]
    const dimensions = request.dimensions ?? this.options.embeddings ?? 16
    const embeddings = inputs.map(input => {
      const vector = hashVector(input, dimensions)
      return request.normalize === false ? vector : normalize(vector)
    })
    return {
      model: request.model || "fake-embed",
      embeddings,
      dimensions,
      normalized: request.normalize !== false,
      usage: {inputTokens: inputs.reduce((total, input) => total + estimateTokens(input), 0), outputTokens: 0},
    }
  }

  async rerank(request: RerankRequest): Promise<RerankResponse> {
    this.stepCall()
    const terms = request.query.toLowerCase().split(/\W+/).filter(Boolean)
    const scored = request.documents.map((document, index) => {
      const haystack = document.toLowerCase()
      const score = terms.length === 0 ? 0 : terms.filter(term => haystack.includes(term)).length / terms.length
      return {index, score, document}
    }).sort((left, right) => right.score - left.score || left.index - right.index)
    const results = scored.slice(0, request.topN ?? scored.length)
    return {
      model: request.model || "fake-rerank",
      results,
      usage: {inputTokens: request.documents.reduce((total, document) => total + estimateTokens(document), 0), outputTokens: 0},
    }
  }

  async image(request: ImageRequest): Promise<ImageResponse> {
    this.stepCall()
    const base64 = Buffer.from(`fake-image:${request.prompt}:${request.size ?? "1024x1024"}`).toString("base64")
    return {
      model: request.model || "fake-image",
      images: [{base64, contentType: "image/png"}],
      usage: {inputTokens: 0, outputTokens: 0, units: request.n ?? 1},
      generated: true,
    }
  }

  async transcribe(request: TranscriptionRequest): Promise<TranscriptionResponse> {
    this.stepCall()
    const text = "Transcription déterministe du fournisseur fake."
    return {
      model: request.model || "fake-transcribe",
      text,
      language: request.language ?? "fr",
      durationSeconds: 1,
      segments: request.timestamps ? [{start: 0, end: 1, text}] : undefined,
      usage: {inputTokens: 0, outputTokens: estimateTokens(text), units: 1},
    }
  }

  async speech(request: SpeechRequest): Promise<SpeechResponse> {
    this.stepCall()
    return {
      model: request.model || "fake-speech",
      audio: {base64: Buffer.from(`fake-audio:${request.text}`).toString("base64"), contentType: "audio/mpeg"},
      usage: {inputTokens: estimateTokens(request.text), outputTokens: 0, units: request.text.length},
    }
  }

  async moderate(request: ModerationRequest): Promise<ModerationResponse> {
    this.stepCall()
    const inputs = Array.isArray(request.input) ? request.input : [request.input]
    const flagged = inputs.some(input => /\b(violence|haine|abuse|explosif)\b/i.test(input))
    return {
      model: request.model || "fake-moderate",
      flagged,
      categories: {violence: flagged, hate: false, sexual: false},
      scores: {violence: flagged ? 0.95 : 0.01, hate: 0.01, sexual: 0.01},
      usage: {inputTokens: inputs.reduce((total, input) => total + estimateTokens(input), 0), outputTokens: 0},
    }
  }

  async health(): Promise<ProviderHealthReport> {
    return {status: "healthy", latencyMs: 0, message: "Fournisseur fake déterministe, hors ligne."}
  }
}
