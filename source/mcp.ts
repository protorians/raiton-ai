import {t} from "raiton/contracts"
import type {CapabilityKind} from "./types.ts"

export interface McpToolDefinition {
  name: string
  description: string
  scope: string
  rateLimit: string
  input: Record<string, unknown>
  output: Record<string, unknown>
}

/**
 * Declarative MCP tool catalogue. The Raiton MCP server turns these entries
 * into tools backed by the same CQRS handlers and guards as REST; no second
 * business path is created here.
 */
export const AI_MCP_TOOLS: McpToolDefinition[] = [
  {
    name: "ai.chat",
    description: "Chat completion with routing, tools, guardrails and usage.",
    scope: "ai:chat",
    rateLimit: "per-key",
    input: {type: "object", properties: {prompt: {type: "string"}, model: {type: "string"}, tools: {type: "array"}}, required: ["prompt"]},
    output: {type: "object", properties: {content: {type: "string"}, model: {type: "string"}, provider: {type: "string"}, toolCalls: {type: "array"}}},
  },
  {
    name: "ai.embed",
    description: "Embeddings for one text or a batch.",
    scope: "ai:embed",
    rateLimit: "batch-size",
    input: {type: "object", properties: {input: {type: ["string", "array"]}, model: {type: "string"}}, required: ["input"]},
    output: {type: "object", properties: {embeddings: {type: "array"}, dimensions: {type: "number"}}},
  },
  {
    name: "ai.rerank",
    description: "Rerank passages for a query.",
    scope: "ai:rerank",
    rateLimit: "batch-size",
    input: {type: "object", properties: {query: {type: "string"}, documents: {type: "array"}}, required: ["query", "documents"]},
    output: {type: "object", properties: {results: {type: "array"}}},
  },
  {name: "ai.transcribe", description: "Transcribe audio.", scope: "ai:audio", rateLimit: "duration", input: {type: "object", properties: {audio: {type: "object"}}}, output: {type: "object", properties: {text: {type: "string"}}}},
  {name: "ai.speech", description: "Synthesize speech.", scope: "ai:audio", rateLimit: "size", input: {type: "object", properties: {text: {type: "string"}}}, output: {type: "object", properties: {audio: {type: "object"}}}},
  {name: "ai.image", description: "Generate or edit an image.", scope: "ai:image", rateLimit: "size", input: {type: "object", properties: {prompt: {type: "string"}}}, output: {type: "object", properties: {images: {type: "array"}}}},
  {name: "ai.models", description: "List models, capabilities, limits and prices.", scope: "ai:read", rateLimit: "none", input: {type: "object"}, output: {type: "array"}},
  {name: "ai.cost", description: "Read usage and cost by dimension.", scope: "ai:usage:read", rateLimit: "none", input: {type: "object"}, output: {type: "object"}},
  {name: "ai.prompt", description: "Read, create, activate, deprecate or roll back a prompt version.", scope: "ai:prompt:write", rateLimit: "none", input: {type: "object"}, output: {type: "object"}},
  {name: "ai.eval", description: "Run or inspect an evaluation.", scope: "ai:eval", rateLimit: "cost", input: {type: "object"}, output: {type: "object"}},
  {name: "ai.route.explain", description: "Explain a routing decision without calling a provider.", scope: "ai:read", rateLimit: "none", input: {type: "object"}, output: {type: "object"}},
]

export const AI_MCP_RESOURCES = [
  {uri: "ai://models", name: "Models", description: "Signed model catalogue and prices."},
  {uri: "ai://prompts", name: "Prompts", description: "Prompt versions and active channels."},
  {uri: "ai://policies", name: "Policies", description: "Routing, guardrail, residency and kill-switch policies."},
]

export const AI_MCP_PROMPTS = [
  {name: "summarize", description: "Summarize a document with a typed output schema."},
  {name: "classify", description: "Classify a text into a declared enum."},
  {name: "rag-answer", description: "Answer with citations from retrieved chunks."},
]

export function scopeForCapability(capability: CapabilityKind): string {
  switch (capability) {
    case "chat": return "ai:chat"
    case "embed": return "ai:embed"
    case "rerank": return "ai:rerank"
    case "image": return "ai:image"
    case "transcribe":
    case "speech": return "ai:audio"
    case "moderate": return "ai:guardrail"
    case "vision": return "ai:chat"
  }
}

/** Shape ready for the Raiton MCP manifest. */
export function mcpManifest() {
  return {
    tools: AI_MCP_TOOLS,
    resources: AI_MCP_RESOURCES,
    prompts: AI_MCP_PROMPTS,
    contractVersion: "1.0.0",
    schema: t.any(),
  }
}
