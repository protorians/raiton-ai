import type {AiAdapter, AiModuleConfig, ProviderToolCall, ToolCall, ToolDefinition } from "./types.ts"
import {AiError, AI_ERRORS} from "./errors.ts"
import {validateSchema, extractJson} from "./utils/schema.ts"

export interface ToolRegistration {
  name: string
  description: string
  inputSchema: Record<string, unknown>
  strict?: boolean
  sideEffect?: ToolDefinition["sideEffect"]
  scopes?: string[]
  timeoutMs?: number
}

export class ToolService {
  constructor(
    private readonly adapter: AiAdapter,
    private readonly config: AiModuleConfig,
  ) {}

  async register(input: ToolRegistration): Promise<ToolDefinition> {
    if (!input.name || !/^[a-zA-Z0-9_-]{1,64}$/.test(input.name)) {
      throw new AiError(AI_ERRORS.TOOL_SCHEMA_INVALID, {field: "name", value: input.name})
    }
    if (!input.inputSchema || typeof input.inputSchema !== "object" || !(input.inputSchema as any).type) {
      throw new AiError(AI_ERRORS.TOOL_SCHEMA_INVALID, {field: "inputSchema", tool: input.name})
    }
    const existing = await this.adapter.toolDefinitions.findOne({name: input.name})
    const data = {
      name: input.name,
      description: input.description,
      inputSchema: input.inputSchema,
      strict: input.strict ?? true,
      sideEffect: input.sideEffect ?? "none",
      scopes: input.scopes ?? [],
      timeoutMs: input.timeoutMs ?? 30_000,
    }
    return existing
      ? (await this.adapter.toolDefinitions.update(existing.id, data))!
      : this.adapter.toolDefinitions.create(data)
  }

  async get(name: string): Promise<ToolDefinition> {
    const tool = await this.adapter.toolDefinitions.findOne({name})
    if (!tool) throw new AiError(AI_ERRORS.TOOL_SCHEMA_INVALID, {tool: name, hint: "Outil non déclaré."})
    return tool
  }

  async list(): Promise<ToolDefinition[]> {
    return this.adapter.toolDefinitions.findMany({}, {orderBy: "name"})
  }

  async definitionsFor(names: string[]): Promise<Array<{name: string; description?: string; inputSchema: Record<string, unknown>; strict: boolean}>> {
    const definitions = await Promise.all(names.map(name => this.get(name)))
    return definitions.map(definition => ({
      name: definition.name,
      description: definition.description,
      inputSchema: definition.inputSchema,
      strict: definition.strict,
    }))
  }

  /**
   * Validate and normalise tool calls returned by a model. The gateway never
   * executes a tool: it returns validated calls to @raiton/agents.
   */
  async normaliseCalls(requestId: string, calls: ProviderToolCall[] = [], options: {strict?: boolean} = {}): Promise<ToolCall[]> {
    const results: ToolCall[] = []
    const issues: Array<{tool: string; message: string; path?: string}> = []
    for (const [index, call] of calls.entries()) {
      const definition = await this.adapter.toolDefinitions.findOne({name: call.name})
      if (!definition) {
        issues.push({tool: call.name, message: "Outil inconnu"})
        results.push(await this.adapter.toolCalls.create({
          requestId,
          tool: call.name,
          arguments: {},
          valid: false,
          parallelIndex: index,
          status: "invalid",
        }))
        continue
      }
      const args = typeof call.arguments === "string" ? extractJson(call.arguments) : call.arguments
      if (!args || typeof args !== "object") {
        issues.push({tool: call.name, message: "Arguments JSON invalides"})
        results.push(await this.adapter.toolCalls.create({
          requestId,
          tool: call.name,
          arguments: {},
          valid: false,
          parallelIndex: index,
          status: "invalid",
        }))
        continue
      }
      const validation = validateSchema(args, definition.inputSchema)
      if (!validation.valid) {
        issues.push({tool: call.name, message: validation.errors.map(error => `${error.path}:${error.keyword}`).join(", "), path: validation.errors[0]?.path})
        results.push(await this.adapter.toolCalls.create({
          requestId,
          tool: call.name,
          arguments: args as Record<string, unknown>,
          valid: false,
          parallelIndex: index,
          status: "invalid",
        }))
        continue
      }
      results.push(await this.adapter.toolCalls.create({
        requestId,
        tool: call.name,
        arguments: args as Record<string, unknown>,
        valid: true,
        parallelIndex: index,
        status: "requested",
      }))
    }
    if (issues.length && (options.strict ?? this.config.capabilities.includes("tools"))) {
      throw new AiError(AI_ERRORS.TOOL_CALL_INVALID, {issues})
    }
    return results
  }

  async callsFor(requestId: string): Promise<ToolCall[]> {
    return this.adapter.toolCalls.findMany({requestId}, {orderBy: "parallelIndex"})
  }
}
