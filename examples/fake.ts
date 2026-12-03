import {createAiKernel, MemoryAiAdapter} from "@raiton/ai"

const ai = createAiKernel({
  defaultProvider: "fake",
  defaultModel: "fake-chat",
  capabilities: ["providers", "models", "routing", "prompts", "tools", "guardrails", "usage", "cache", "evals"],
}, {adapter: new MemoryAiAdapter()})

await ai.seed()

const chat = await ai.gateway.chat({
  prompt: "Résume ce texte en une phrase.",
  cache: true,
  explain: true,
})
console.log(chat.content)
console.log("route:", chat.route?.selected, "cost:", chat.cost.amount, chat.cost.currency)

const embedding = await ai.gateway.embed({input: "bonjour"})
console.log("embedding:", embedding.dimensions, embedding.embeddings[0]?.slice(0, 4))
