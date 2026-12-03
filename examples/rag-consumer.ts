import {createAiKernel, MemoryAiAdapter} from "@raiton/ai"

// Example consumer for @raiton/knowledge: it only needs embeddings and rerank.
const ai = createAiKernel({
  defaultProvider: "fake",
  defaultModel: "fake-chat",
  capabilities: ["providers", "models", "routing", "usage", "cache"],
}, {adapter: new MemoryAiAdapter()})

await ai.seed()

export async function indexDocuments(documents: string[]) {
  const vectors = await ai.gateway.embed({input: documents, normalize: true})
  return documents.map((document, index) => ({document, vector: vectors.embeddings[index]}))
}

export async function search(query: string, documents: string[]) {
  const reranked = await ai.gateway.rerank({
    query,
    documents,
    topN: 3,
  })
  return reranked.results
}

console.log(await search("capitale de la France", ["Berlin", "Paris", "Madrid"]))
