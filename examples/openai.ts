import {createAiKernel, MemoryAiAdapter, presetConfig} from "@raiton/ai"

process.env.OPENAI_API_KEY ??= "sk-provided-at-runtime"

const ai = createAiKernel(presetConfig("openai"), {adapter: new MemoryAiAdapter()})
await ai.seed()

const result = await ai.gateway.chat({
  prompt: "Explique la différence entre latence et débit.",
  explain: true,
})

console.log(result.content)
console.log("provider:", result.provider, "model:", result.model)
console.log("tokens:", result.usage, "cost:", result.cost)
