import type {AiContext} from "./types.ts"
import {AI_ERRORS, AiError} from "./errors.ts"

/**
 * Stable scope catalogue. External surfaces must carry one of these scopes;
 * internal trusted callers (no `scopes` field) are not asked to synthesise a
 * principal. An empty array is a real principal with no grant and is refused.
 */
export const AI_SCOPES = {
  read: "ai:read",
  chat: "ai:chat",
  embed: "ai:embed",
  rerank: "ai:rerank",
  image: "ai:image",
  audio: "ai:audio",
  guardrail: "ai:guardrail",
  providerRead: "ai:provider:read",
  usageRead: "ai:usage:read",
  usageWrite: "ai:usage:write",
  promptRead: "ai:prompt:read",
  promptWrite: "ai:prompt:write",
  eval: "ai:eval",
  experiment: "ai:experiment",
  batch: "ai:batch",
  cache: "ai:cache",
  governanceRead: "ai:governance:read",
  governanceWrite: "ai:governance",
  feedback: "ai:feedback",
  compat: "ai:compat",
  admin: "ai:admin",
} as const

export type AiScope = (typeof AI_SCOPES)[keyof typeof AI_SCOPES]

const CONTRACT_SCOPES: Record<string, string[]> = {
  "ai.chat": [AI_SCOPES.chat],
  "ai.chat.stream": [AI_SCOPES.chat],
  "ai.stream.replay": [AI_SCOPES.chat],
  "ai.stream.cancel": [AI_SCOPES.chat],
  "ai.embed": [AI_SCOPES.embed],
  "ai.rerank": [AI_SCOPES.rerank],
  "ai.image": [AI_SCOPES.image],
  "ai.transcribe": [AI_SCOPES.audio],
  "ai.speech": [AI_SCOPES.audio],
  "ai.moderate": [AI_SCOPES.guardrail],
  "ai.route.explain": [AI_SCOPES.read],
  "ai.route.policy.define": [AI_SCOPES.governanceWrite],
  "ai.prompt.list": [AI_SCOPES.read, AI_SCOPES.promptRead],
  "ai.prompt.diff": [AI_SCOPES.read, AI_SCOPES.promptRead],
  "ai.prompt.lint": [AI_SCOPES.promptWrite],
  "ai.prompt.publish": [AI_SCOPES.promptWrite],
  "ai.prompt.activate": [AI_SCOPES.promptWrite],
  "ai.prompt.deprecate": [AI_SCOPES.promptWrite],
  "ai.prompt.rollback": [AI_SCOPES.promptWrite],
  "ai.models.list": [AI_SCOPES.read],
  "ai.models.explain": [AI_SCOPES.read],
  "ai.models.price": [AI_SCOPES.read],
  "ai.providers.list": [AI_SCOPES.providerRead],
  "ai.providers.health": [AI_SCOPES.providerRead],
  "ai.policy.list": [AI_SCOPES.governanceRead],
  "ai.policy.kill-switch.activate": [AI_SCOPES.governanceWrite],
  "ai.policy.kill-switch.deactivate": [AI_SCOPES.governanceWrite],
  "ai.usage.summary": [AI_SCOPES.usageRead],
  "ai.usage.list": [AI_SCOPES.usageRead],
  "ai.usage.export": [AI_SCOPES.usageRead, AI_SCOPES.usageWrite],
  "ai.cost.forecast": [AI_SCOPES.usageRead],
  "ai.cache.stats": [AI_SCOPES.cache],
  "ai.cache.purge": [AI_SCOPES.cache],
  "ai.eval.dataset.create": [AI_SCOPES.eval],
  "ai.eval.run": [AI_SCOPES.eval],
  "ai.eval.list": [AI_SCOPES.eval],
  "ai.eval.report": [AI_SCOPES.eval],
  "ai.experiment.create": [AI_SCOPES.experiment],
  "ai.experiment.start": [AI_SCOPES.experiment],
  "ai.experiment.stop": [AI_SCOPES.experiment],
  "ai.experiment.assign": [AI_SCOPES.experiment],
  "ai.experiment.list": [AI_SCOPES.experiment],
  "ai.batch.submit": [AI_SCOPES.batch],
  "ai.batch.process": [AI_SCOPES.batch],
  "ai.batch.cancel": [AI_SCOPES.batch],
  "ai.batch.list": [AI_SCOPES.batch],
  "ai.batch.export": [AI_SCOPES.batch],
  "ai.audit.list": [AI_SCOPES.governanceRead],
  "ai.governance.dsr.export": [AI_SCOPES.governanceWrite],
  "ai.governance.dsr.erase": [AI_SCOPES.governanceWrite],
  "ai.feedback.record": [AI_SCOPES.feedback],
  "ai.compat.chat": [AI_SCOPES.compat, AI_SCOPES.chat],
  "ai.compat.embeddings": [AI_SCOPES.compat, AI_SCOPES.embed],
  "ai.compat.models": [AI_SCOPES.compat, AI_SCOPES.read],
}

const PATH_SCOPES: Array<{prefix: string; scopes: string[]}> = [
  {prefix: "/ai/health", scopes: []},
  {prefix: "/ai/chat/stream", scopes: [AI_SCOPES.chat]},
  {prefix: "/ai/chat", scopes: [AI_SCOPES.chat]},
  {prefix: "/ai/stream", scopes: [AI_SCOPES.chat]},
  {prefix: "/ai/embed", scopes: [AI_SCOPES.embed]},
  {prefix: "/ai/rerank", scopes: [AI_SCOPES.rerank]},
  {prefix: "/ai/image", scopes: [AI_SCOPES.image]},
  {prefix: "/ai/transcribe", scopes: [AI_SCOPES.audio]},
  {prefix: "/ai/speech", scopes: [AI_SCOPES.audio]},
  {prefix: "/ai/moderate", scopes: [AI_SCOPES.guardrail]},
  {prefix: "/ai/models", scopes: [AI_SCOPES.read]},
  {prefix: "/ai/route", scopes: [AI_SCOPES.read]},
  {prefix: "/ai/providers", scopes: [AI_SCOPES.providerRead]},
  {prefix: "/ai/usage", scopes: [AI_SCOPES.usageRead]},
  {prefix: "/ai/cost", scopes: [AI_SCOPES.usageRead]},
  {prefix: "/ai/cache", scopes: [AI_SCOPES.cache]},
  {prefix: "/ai/prompts", scopes: [AI_SCOPES.promptRead, AI_SCOPES.promptWrite]},
  {prefix: "/ai/evals", scopes: [AI_SCOPES.eval]},
  {prefix: "/ai/experiments", scopes: [AI_SCOPES.experiment]},
  {prefix: "/ai/batches", scopes: [AI_SCOPES.batch]},
  {prefix: "/ai/policies", scopes: [AI_SCOPES.governanceRead, AI_SCOPES.governanceWrite]},
  {prefix: "/ai/audit", scopes: [AI_SCOPES.governanceRead]},
  {prefix: "/ai/feedback", scopes: [AI_SCOPES.feedback]},
  {prefix: "/v1", scopes: [AI_SCOPES.compat]},
]

function matches(granted: string, required: string): boolean {
  if (granted === "*" || granted === required) return true
  if (granted === AI_SCOPES.admin && required.startsWith("ai:")) return true
  if (granted.endsWith(":*") && required.startsWith(granted.slice(0, -1))) return true
  return false
}

export function hasScope(scopes: readonly string[] | undefined, required: string): boolean {
  if (!required) return true
  if (scopes === undefined) return true
  return scopes.some(granted => matches(granted, required))
}

export function scopesForContract(name: string): string[] {
  return CONTRACT_SCOPES[name] ?? []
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

export function scopesForPath(pathname: string): string[] {
  const path = normalizePath(pathname)
  const match = [...PATH_SCOPES]
    .sort((left, right) => right.prefix.length - left.prefix.length)
    .find(candidate => path === candidate.prefix || path.startsWith(`${candidate.prefix}/`))
  return match?.scopes ?? []
}

/**
 * Enforce scopes at the surface boundary. `scopes === undefined` means an
 * internal, already-trusted caller (job, CLI administration, direct gateway
 * test); an external principal always carries an array, even when empty.
 */
export function assertScopes(
  ctx: Pick<AiContext, "scopes">,
  required: string[],
  details: {surface?: string; operation?: string; alternatives?: boolean} = {},
): void {
  if (required.length === 0) return
  if (ctx.scopes === undefined) return
  const allowed = details.alternatives
    ? required.some(scope => hasScope(ctx.scopes, scope))
    : required.every(scope => hasScope(ctx.scopes, scope))
  if (allowed) return
  throw new AiError(AI_ERRORS.SCOPE_DENIED, {
    required,
    granted: [...ctx.scopes],
    ...(details.surface ? {surface: details.surface} : {}),
    ...(details.operation ? {operation: details.operation} : {}),
  })
}

export function assertContractScopes(ctx: Pick<AiContext, "scopes">, name: string, surface = "cqrs"): void {
  assertScopes(ctx, scopesForContract(name), {surface, operation: name, alternatives: true})
}

export function assertPathScopes(ctx: Pick<AiContext, "scopes">, pathname: string, surface = "rest"): void {
  assertScopes(ctx, scopesForPath(pathname), {surface, operation: pathname, alternatives: true})
}
