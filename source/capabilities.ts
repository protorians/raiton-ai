import type {AiModuleConfig, CapabilityId} from "./types.ts"
import {AI_ERRORS, AiError} from "./errors.ts"
import {normalizeCapability} from "./config.ts"

/**
 * Capability routing for every surface. A capability that is not enabled must
 * not be reachable through REST, GraphQL, CQRS, CLI, MCP or a scheduled job.
 * The mapping is declarative so a new route/command cannot silently bypass the
 * gate.
 */
export type CapabilitySurface = "rest" | "graphql" | "cqrs" | "cli" | "job" | "mcp"

const CONTRACT_CAPABILITIES: Record<string, CapabilityId[]> = {
  "ai.chat": ["routing"],
  "ai.chat.stream": ["streaming", "routing"],
  "ai.stream.replay": ["streaming"],
  "ai.stream.cancel": ["streaming"],
  "ai.embed": ["models"],
  "ai.rerank": ["models"],
  "ai.image": ["multimodal"],
  "ai.transcribe": ["multimodal"],
  "ai.speech": ["multimodal"],
  "ai.moderate": ["guardrails"],
  "ai.route.explain": ["routing"],
  "ai.route.policy.define": ["routing"],
  "ai.prompt.publish": ["prompts"],
  "ai.prompt.activate": ["prompts"],
  "ai.prompt.deprecate": ["prompts"],
  "ai.prompt.rollback": ["prompts"],
  "ai.prompt.lint": ["prompts"],
  "ai.prompt.diff": ["prompts"],
  "ai.prompt.list": ["prompts"],
  "ai.models.list": ["models"],
  "ai.models.explain": ["models"],
  "ai.models.price": ["models"],
  "ai.providers.list": ["providers"],
  "ai.providers.health": ["providers"],
  "ai.policy.list": ["governance"],
  "ai.policy.kill-switch.activate": ["governance"],
  "ai.policy.kill-switch.deactivate": ["governance"],
  "ai.usage.summary": ["usage"],
  "ai.usage.list": ["usage"],
  "ai.usage.export": ["usage"],
  "ai.cost.forecast": ["cost-ops"],
  "ai.cache.stats": ["cache"],
  "ai.cache.purge": ["cache"],
  "ai.eval.dataset.create": ["evals"],
  "ai.eval.run": ["evals"],
  "ai.eval.list": ["evals"],
  "ai.eval.report": ["evals"],
  "ai.experiment.create": ["experiments"],
  "ai.experiment.start": ["experiments"],
  "ai.experiment.stop": ["experiments"],
  "ai.experiment.assign": ["experiments"],
  "ai.experiment.list": ["experiments"],
  "ai.batch.submit": ["batches"],
  "ai.batch.process": ["batches"],
  "ai.batch.cancel": ["batches"],
  "ai.batch.list": ["batches"],
  "ai.batch.export": ["batches"],
  "ai.health": ["foundation"],
  "ai.audit.list": ["governance"],
  "ai.governance.dsr.export": ["governance"],
  "ai.governance.dsr.erase": ["governance"],
  "ai.feedback.record": ["evals"],
  "ai.compat.chat": ["compat"],
  "ai.compat.embeddings": ["compat"],
  "ai.compat.models": ["compat"],
}

const PATH_CAPABILITIES: Array<{prefix: string; capabilities: CapabilityId[]}> = [
  {prefix: "/ai/health", capabilities: ["foundation"]},
  {prefix: "/ai/chat/stream", capabilities: ["streaming", "routing"]},
  {prefix: "/ai/chat", capabilities: ["routing"]},
  {prefix: "/ai/stream", capabilities: ["streaming"]},
  {prefix: "/ai/embed", capabilities: ["models"]},
  {prefix: "/ai/rerank", capabilities: ["models"]},
  {prefix: "/ai/image", capabilities: ["multimodal"]},
  {prefix: "/ai/transcribe", capabilities: ["multimodal"]},
  {prefix: "/ai/speech", capabilities: ["multimodal"]},
  {prefix: "/ai/moderate", capabilities: ["guardrails"]},
  {prefix: "/ai/models", capabilities: ["models"]},
  {prefix: "/ai/route", capabilities: ["routing"]},
  {prefix: "/ai/providers", capabilities: ["providers"]},
  {prefix: "/ai/usage", capabilities: ["usage"]},
  {prefix: "/ai/cost", capabilities: ["cost-ops"]},
  {prefix: "/ai/cache", capabilities: ["cache"]},
  {prefix: "/ai/prompts", capabilities: ["prompts"]},
  {prefix: "/ai/evals", capabilities: ["evals"]},
  {prefix: "/ai/experiments", capabilities: ["experiments"]},
  {prefix: "/ai/batches", capabilities: ["batches"]},
  {prefix: "/ai/policies", capabilities: ["governance"]},
  {prefix: "/ai/audit", capabilities: ["governance"]},
  {prefix: "/ai/feedback", capabilities: ["evals"]},
  {prefix: "/v1", capabilities: ["compat"]},
]

const CLI_CAPABILITIES: Record<string, CapabilityId[]> = {
  doctor: ["foundation"],
  chat: ["routing"],
  embed: ["models"],
  rerank: ["models"],
  transcribe: ["multimodal"],
  speak: ["multimodal"],
  image: ["multimodal"],
  cost: ["usage", "cost-ops"],
  usage: ["usage"],
  eval: ["evals"],
  experiment: ["experiments"],
  batch: ["batches"],
  prompt: ["prompts"],
  cache: ["cache"],
  route: ["routing"],
  policy: ["governance"],
  compat: ["compat"],
  playground: ["routing"],
  providers: ["providers"],
  models: ["models"],
  prices: ["models"],
}

export function capabilitiesForContract(name: string): CapabilityId[] {
  return CONTRACT_CAPABILITIES[name] ?? []
}

function normalizePath(pathname: string): string {
  const clean = pathname.split("?")[0].replace(/\/+$/, "") || "/"
  const aiIndex = clean.indexOf("/ai/")
  if (aiIndex >= 0) return clean.slice(aiIndex)
  const v1Index = clean.indexOf("/v1/")
  if (v1Index >= 0) return clean.slice(v1Index)
  if (clean.endsWith("/ai")) return "/ai"
  if (clean.endsWith("/v1")) return "/v1"
  return clean
}

export function capabilitiesForPath(pathname: string): CapabilityId[] {
  const path = normalizePath(pathname)
  // The longest prefix wins so `/ai/chat/stream` is not shadowed by `/ai/chat`.
  const match = [...PATH_CAPABILITIES]
    .sort((left, right) => right.prefix.length - left.prefix.length)
    .find(candidate => path === candidate.prefix || path.startsWith(`${candidate.prefix}/`))
  return match?.capabilities ?? []
}

export function capabilitiesForCli(command: string): CapabilityId[] {
  return CLI_CAPABILITIES[command] ?? []
}

export function capabilityEnabled(config: AiModuleConfig, capability: CapabilityId): boolean {
  return capability === "foundation" || config.capabilities.includes(capability)
}

export function assertCapability(
  config: AiModuleConfig,
  capability: CapabilityId | CapabilityId[],
  details: {surface: CapabilitySurface; operation?: string} = {surface: "cqrs"},
): void {
  const required = Array.isArray(capability) ? capability : [capability]
  const missing = required.filter(entry => !capabilityEnabled(config, entry))
  if (missing.length === 0) return
  throw new AiError(AI_ERRORS.CAPABILITY_DISABLED, {
    capability: missing[0],
    capabilities: missing,
    surface: details.surface,
    ...(details.operation ? {operation: details.operation} : {}),
    hint: `Activez ${missing.join(", ")} ou retirez l'appel de cette surface.`,
  })
}

export function assertContractCapability(config: AiModuleConfig, name: string, surface: CapabilitySurface = "cqrs"): void {
  assertCapability(config, capabilitiesForContract(name), {surface, operation: name})
}

export function assertCliCapability(config: AiModuleConfig, command: string): void {
  assertCapability(config, capabilitiesForCli(command), {surface: "cli", operation: command})
}

/** Re-normalise a config capability list for callers that accept aliases. */
export function normalizeCapabilities(values: Array<CapabilityId | string>): CapabilityId[] {
  return values.map(value => normalizeCapability(value))
}
