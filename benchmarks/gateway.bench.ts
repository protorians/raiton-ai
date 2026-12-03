import "reflect-metadata"
import {MemoryAiAdapter} from "../source/adapters/memory.ts"
import {createAiKernel} from "../source/kernel.ts"

/**
 * NFR reference harness (NFR-001 to NFR-004). Run with `bun run bench`.
 * Timings are only meaningful on a documented reference environment; the
 * figures printed here are a baseline, not a CI gate.
 */
const ITERATIONS = Number(process.env.AI_BENCH_ITERATIONS ?? 200)

function percentile(values: number[], ratio: number): number {
  const sorted = [...values].sort((left, right) => left - right)
  const index = Math.min(sorted.length - 1, Math.floor(sorted.length * ratio))
  return sorted[index] ?? 0
}

async function measure(label: string, work: () => Promise<unknown>): Promise<void> {
  for (let index = 0; index < Math.min(20, ITERATIONS); index += 1) await work()
  const samples: number[] = []
  for (let index = 0; index < ITERATIONS; index += 1) {
    const started = performance.now()
    await work()
    samples.push(performance.now() - started)
  }
  const total = samples.reduce((sum, value) => sum + value, 0)
  console.log(JSON.stringify({
    label,
    iterations: samples.length,
    meanMs: Number((total / samples.length).toFixed(3)),
    p50Ms: Number(percentile(samples, 0.5).toFixed(3)),
    p95Ms: Number(percentile(samples, 0.95).toFixed(3)),
    p99Ms: Number(percentile(samples, 0.99).toFixed(3)),
  }))
}

async function main(): Promise<void> {
  const kernel = createAiKernel({
    defaultProvider: "fake",
    defaultModel: "fake-chat",
    capabilities: ["foundation", "providers", "models", "routing", "streaming", "prompts", "tools", "guardrails", "usage", "cache"],
  }, {adapter: new MemoryAiAdapter(), validateSecrets: false})
  await kernel.seed()

  await measure("gateway.chat (fake, no cache)", () => kernel.gateway.chat({prompt: "Bonjour"}))
  await measure("gateway.embed (fake, no cache)", () => kernel.gateway.embed({input: "bonjour"}))
  await measure("gateway.chat (exact cache hit)", async () => {
    await kernel.gateway.chat({prompt: "Bonjour", cache: true})
    return kernel.gateway.chat({prompt: "Bonjour", cache: true})
  })
  await measure("router.explain", () => kernel.gateway.explain({capability: "chat", prompt: "Bonjour"}))
  await measure("control-plane models list", () => kernel.catalog.list())
  console.log(JSON.stringify({
    reference: {
      runtime: `bun ${Bun.version}`,
      platform: process.platform,
      arch: process.arch,
      node: process.version,
    },
    budgets: {
      gatewayOverheadP95Ms: 50,
      streamFirstTokenP95Ms: 100,
      exactCacheP95Ms: 50,
      semanticCacheP95Ms: 150,
      controlPlaneP95Ms: 300,
    },
  }))
}

await main()
