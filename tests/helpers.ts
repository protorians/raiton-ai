import "reflect-metadata"
import {AiRuntime, createAiKernel, type AiKernel, type AiKernelOptions} from "../source/kernel.ts"
import {MemoryAiAdapter} from "../source/adapters/memory.ts"
import type {AiModuleConfigInput} from "../source/types.ts"

export const ALL_CAPABILITIES = [
  "foundation", "providers", "models", "routing", "streaming", "prompts", "tools",
  "guardrails", "usage", "cache", "evals", "experiments", "multimodal", "batches",
  "governance", "compat", "prompt-ops", "cost-ops",
] as const

process.env.AI_PROMPT_SIGNING_SECRET = "test-ai-signing-secret"
process.env.AI_EXPORT_SIGNING_SECRET = "test-ai-export-secret"

export function config(input: AiModuleConfigInput = {}): AiModuleConfigInput {
  return {
    mode: "single",
    defaultProvider: "fake",
    defaultModel: "fake-chat",
    capabilities: [...ALL_CAPABILITIES],
    ...input,
  }
}

export async function makeKernel(input: AiModuleConfigInput = {}, options: AiKernelOptions = {}): Promise<AiKernel> {
  AiRuntime.reset()
  const kernel = createAiKernel(config(input), {
    adapter: new MemoryAiAdapter(),
    validateSecrets: false,
    ...options,
  })
  AiRuntime.use(kernel)
  await kernel.seed()
  return kernel
}

export function clean(kernel: AiKernel): void {
  AiRuntime.reset()
}
