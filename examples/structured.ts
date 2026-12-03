import {createAiKernel, MemoryAiAdapter} from "@raiton/ai"

const ai = createAiKernel({
  defaultProvider: "fake",
  defaultModel: "fake-chat",
  capabilities: ["providers", "models", "routing", "prompts", "guardrails", "usage"],
}, {adapter: new MemoryAiAdapter()})

await ai.seed()

const result = await ai.gateway.chat({
  prompt: "Résume ce texte.",
  responseSchema: {
    type: "object",
    properties: {summary: {type: "string", maxLength: 280}},
    required: ["summary"],
    additionalProperties: false,
  },
})

console.log(JSON.parse(result.content))
