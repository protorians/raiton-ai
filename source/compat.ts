import type { AiContext, ChatInput, ProviderWireMessage } from "./types.ts"
import {AiError, AI_ERRORS, isAiError} from "./errors.ts"
import {Gateway} from "./gateway.ts"
import {ModelCatalog} from "./catalog.ts"

export interface OpenAiChatBody {
  model: string
  messages: Array<{role: string; content: any; name?: string; tool_call_id?: string}>
  temperature?: number
  max_tokens?: number
  max_completion_tokens?: number
  stream?: boolean
  tools?: Array<{type: string; function: {name: string; description?: string; parameters: Record<string, unknown>; strict?: boolean}}>
  tool_choice?: any
  response_format?: {type: string; json_schema?: {name: string; strict?: boolean; schema: Record<string, unknown>}}
  seed?: number
  user?: string
}

export interface OpenAiEmbeddingBody {
  model: string
  input: string | string[]
  dimensions?: number
  encoding_format?: string
}

export class CompatService {
  constructor(
    private readonly gateway: Gateway,
    private readonly catalog: ModelCatalog,
  ) {}

  private messages(body: OpenAiChatBody): ProviderWireMessage[] {
    return body.messages.map(message => ({
      role: message.role === "developer" ? "system" : message.role as ProviderWireMessage["role"],
      content: typeof message.content === "string" ? message.content : JSON.stringify(message.content),
      name: message.name,
      toolCallId: message.tool_call_id,
    }))
  }

  private tools(body: OpenAiChatBody): ChatInput["tools"] {
    return body.tools?.map(tool => ({
      name: tool.function.name,
      description: tool.function.description,
      inputSchema: tool.function.parameters,
      strict: tool.function.strict,
    })) as ChatInput["tools"]
  }

  async chatCompletions(body: OpenAiChatBody, ctx: AiContext = {}): Promise<Record<string, unknown>> {
    const result = await this.gateway.chat({
      model: body.model,
      messages: this.messages(body),
      temperature: body.temperature,
      maxTokens: body.max_completion_tokens ?? body.max_tokens,
      seed: body.seed,
      stream: body.stream,
      tools: this.tools(body),
      toolChoice: body.tool_choice,
      responseSchema: body.response_format?.type === "json_schema" ? body.response_format.json_schema?.schema : undefined,
      idempotencyKey: ctx.idempotencyKey ?? undefined,
    }, ctx)
    return {
      id: result.id,
      object: "chat.completion",
      created: Math.floor(Date.now() / 1000),
      model: result.model,
      choices: [{
        index: 0,
        message: {
          role: "assistant",
          content: result.content,
          ...(result.toolCalls.length ? {
            tool_calls: result.toolCalls.map(call => ({
              id: call.id,
              type: "function",
              function: {name: call.tool, arguments: JSON.stringify(call.arguments)},
            })),
          } : {}),
        },
        finish_reason: result.finishReason,
      }],
      usage: {
        prompt_tokens: result.usage.inputTokens,
        completion_tokens: result.usage.outputTokens,
        total_tokens: result.usage.inputTokens + result.usage.outputTokens,
      },
      raiton: {
        provider: result.provider,
        cached: result.cached,
        cost: result.cost,
        route: result.route?.selected,
      },
    }
  }

  async *streamChatCompletions(body: OpenAiChatBody, ctx: AiContext = {}): AsyncGenerator<Record<string, unknown>> {
    const stream = await this.gateway.chatStream({
      model: body.model,
      messages: this.messages(body),
      temperature: body.temperature,
      maxTokens: body.max_completion_tokens ?? body.max_tokens,
      seed: body.seed,
      tools: this.tools(body),
      toolChoice: body.tool_choice,
    }, ctx)
    for await (const event of stream.events) {
      if (event.type === "start" || event.type === "heartbeat") continue
      if (event.type === "usage") {
        yield {
          id: stream.requestId,
          object: "chat.completion.chunk",
          created: Math.floor(Date.now() / 1000),
          model: body.model,
          choices: [],
          usage: {
            prompt_tokens: (event.data as any).inputTokens ?? 0,
            completion_tokens: (event.data as any).outputTokens ?? 0,
            total_tokens: ((event.data as any).inputTokens ?? 0) + ((event.data as any).outputTokens ?? 0),
          },
        }
        continue
      }
      const delta = event.type === "delta" ? {content: (event.data as any).content}
        : event.type === "end" ? {}
          : event.type === "error" ? {} : {}
      yield {
        id: stream.requestId,
        object: "chat.completion.chunk",
        created: Math.floor(Date.now() / 1000),
        model: body.model,
        choices: [{
          index: 0,
          delta,
          finish_reason: event.type === "end" ? ((event.data as any).finishReason ?? "stop") : null,
        }],
      }
    }
  }

  async embeddings(body: OpenAiEmbeddingBody, ctx: AiContext = {}): Promise<Record<string, unknown>> {
    const result = await this.gateway.embed({
      model: body.model,
      input: body.input,
      dimensions: body.dimensions,
      idempotencyKey: ctx.idempotencyKey ?? undefined,
    }, ctx)
    const inputs = Array.isArray(body.input) ? body.input : [body.input]
    return {
      object: "list",
      data: result.embeddings.map((embedding, index) => ({object: "embedding", index, embedding})),
      model: result.model,
      usage: {prompt_tokens: result.usage.inputTokens, total_tokens: result.usage.inputTokens},
      raiton: {provider: result.provider, cost: result.cost, cached: result.cached},
      _inputs: inputs.length,
    }
  }

  async models(): Promise<Record<string, unknown>> {
    const models = await this.catalog.list({capability: "chat"})
    return {
      object: "list",
      data: models.map(model => ({
        id: model.modelId,
        object: "model",
        created: Math.floor(Date.parse(model.createdAt) / 1000),
        owned_by: model.provider,
        raiton: {
          name: model.name,
          context_window: model.contextWindow,
          capabilities: model.capabilities,
        },
      })),
    }
  }

  errorBody(error: unknown): {status: number; body: Record<string, unknown>} {
    const aiError = isAiError(error)
      ? error
      : new AiError(AI_ERRORS.PROVIDER_BAD_RESPONSE, {cause: String((error as any)?.message ?? error)})
    return {
      status: aiError.status,
      body: {
        error: {
          message: aiError.message,
          type: aiError.code,
          param: null,
          code: aiError.code,
          retryable: aiError.retryable,
          remediation: aiError.remediation,
          docs: aiError.docsUrl,
        },
      },
    }
  }
}
