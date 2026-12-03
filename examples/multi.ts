import {createAiKernel, MemoryAiAdapter} from "@raiton/ai"

process.env.OPENAI_API_KEY ??= "sk-provided-at-runtime"

const ai = createAiKernel({
  defaultProvider: "openai",
  defaultModel: "gpt-4o-mini",
  providers: {
    openai: {kind: "openai", baseUrl: "https://api.openai.com/v1", apiKeyEnv: "OPENAI_API_KEY", residency: "us"},
    anthropic: {kind: "anthropic", baseUrl: "https://api.anthropic.com/v1", apiKeyEnv: "ANTHROPIC_API_KEY", residency: "us"},
    fake: {kind: "fake"},
  },
  routing: {policy: "default", fallback: ["anthropic", "fake"]},
  capabilities: ["providers", "models", "routing", "prompts", "tools", "guardrails", "usage", "cache"],
}, {adapter: new MemoryAiAdapter()})

await ai.seed()

const decision = await ai.gateway.explain({capability: "chat", prompt: "Bonjour"})
console.log("selected:", decision.selected, "fallback:", decision.fallback)
console.log("candidates:", decision.candidates)

const result = await ai.gateway.chat({prompt: "Bonjour", explain: true})
console.log(result.content)
console.log("served by:", result.provider, result.degraded ?? "nominal")
