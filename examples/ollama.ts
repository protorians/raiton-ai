import {createAiKernel, MemoryAiAdapter, presetConfig} from "@raiton/ai"

// Ollama exposes an OpenAI-compatible endpoint on localhost. Because the
// governance policy blocks private networks by default, local use must opt in
// explicitly by disabling blockPrivateNetwork.
const config = presetConfig("ollama")
config.governance = {blockPrivateNetwork: false, allowlist: ["localhost"]}

const ai = createAiKernel(config, {adapter: new MemoryAiAdapter()})
await ai.seed()

const result = await ai.gateway.chat({prompt: "Bonjour, qui es-tu ?", explain: true})
console.log(result.content)
console.log("route:", result.route?.selected, result.provider)
