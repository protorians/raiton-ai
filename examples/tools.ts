import {createAiKernel, MemoryAiAdapter} from "@raiton/ai"

const ai = createAiKernel({
  defaultProvider: "fake",
  defaultModel: "fake-chat",
  capabilities: ["providers", "models", "routing", "prompts", "tools", "guardrails", "usage", "cache"],
}, {
  adapter: new MemoryAiAdapter(),
  // Script the deterministic fake so the example demonstrates a tool call.
  fake: {
    script: [{
      content: "",
      toolCalls: [{id: "call-1", name: "get_weather", arguments: {city: "Paris"}}],
    }],
  },
})

await ai.seed()
await ai.tools.register({
  name: "get_weather",
  description: "Retourne la météo d'une ville.",
  inputSchema: {
    type: "object",
    properties: {city: {type: "string"}},
    required: ["city"],
    additionalProperties: false,
  },
  sideEffect: "read",
  scopes: ["weather:read"],
})

const result = await ai.gateway.chat({
  prompt: "Quelle est la météo à Paris ?",
  tools: ["get_weather"],
})

console.log("finish:", result.finishReason)
console.log("tool calls:", result.toolCalls)
// The gateway never executes the tool: forward the calls to @raiton/agents.
