import {defineCommand, defineQuery, t} from "raiton/contracts"

const ctx = {
  tenantId: t.optional(t.string()),
  principalId: t.optional(t.string()),
  organizationId: t.optional(t.string()),
  keyId: t.optional(t.string()),
  correlationId: t.optional(t.string()),
  idempotencyKey: t.optional(t.string()),
  locale: t.optional(t.string()),
  scopes: t.optional(t.array(t.string())),
}

const message = t.object({
  role: t.string(),
  content: t.string(),
  name: t.optional(t.string()),
  toolCallId: t.optional(t.string()),
  origin: t.optional(t.string()),
})

const chatPayload = t.object({
  provider: t.optional(t.string()),
  model: t.optional(t.string()),
  messages: t.optional(t.array(message)),
  prompt: t.optional(t.string()),
  promptName: t.optional(t.string()),
  promptVersion: t.optional(t.number()),
  variables: t.optional(t.any()),
  tools: t.optional(t.array(t.any())),
  toolChoice: t.optional(t.any()),
  temperature: t.optional(t.number()),
  maxTokens: t.optional(t.number()),
  seed: t.optional(t.number()),
  responseSchema: t.optional(t.any()),
  stream: t.optional(t.boolean()),
  cache: t.optional(t.boolean()),
  explain: t.optional(t.boolean()),
  ...ctx,
})

export const ChatCommand = defineCommand({name: "ai.chat", version: 1, payload: chatPayload})
export const ChatStreamCommand = defineCommand({name: "ai.chat.stream", version: 1, payload: chatPayload})
export const StreamReplayQuery = defineQuery({
  name: "ai.stream.replay",
  version: 1,
  payload: t.object({sessionId: t.string(), lastEventId: t.optional(t.number())}),
})
export const StreamCancelCommand = defineCommand({
  name: "ai.stream.cancel",
  version: 1,
  payload: t.object({sessionId: t.string(), ...ctx}),
})
export const EmbedCommand = defineCommand({
  name: "ai.embed",
  version: 1,
  payload: t.object({
    provider: t.optional(t.string()),
    model: t.optional(t.string()),
    input: t.any(),
    dimensions: t.optional(t.number()),
    normalize: t.optional(t.boolean()),
    cache: t.optional(t.boolean()),
    ...ctx,
  }),
})
export const RerankCommand = defineCommand({
  name: "ai.rerank",
  version: 1,
  payload: t.object({provider: t.optional(t.string()), model: t.optional(t.string()), query: t.string(), documents: t.array(t.string()), topN: t.optional(t.number()), ...ctx}),
})
export const ImageCommand = defineCommand({
  name: "ai.image",
  version: 1,
  payload: t.object({provider: t.optional(t.string()), model: t.optional(t.string()), prompt: t.string(), size: t.optional(t.string()), quality: t.optional(t.string()), n: t.optional(t.number()), ...ctx}),
})
export const TranscribeCommand = defineCommand({
  name: "ai.transcribe",
  version: 1,
  payload: t.object({provider: t.optional(t.string()), model: t.optional(t.string()), audio: t.any(), language: t.optional(t.string()), timestamps: t.optional(t.boolean()), diarization: t.optional(t.boolean()), ...ctx}),
})
export const SpeechCommand = defineCommand({
  name: "ai.speech",
  version: 1,
  payload: t.object({provider: t.optional(t.string()), model: t.optional(t.string()), text: t.string(), voice: t.optional(t.string()), format: t.optional(t.string()), speed: t.optional(t.number()), ...ctx}),
})
export const ModerateCommand = defineCommand({
  name: "ai.moderate",
  version: 1,
  payload: t.object({provider: t.optional(t.string()), model: t.optional(t.string()), text: t.string(), ...ctx}),
})
export const RouteExplainCommand = defineCommand({
  name: "ai.route.explain",
  version: 1,
  payload: t.object({capability: t.optional(t.string()), provider: t.optional(t.string()), model: t.optional(t.string()), prompt: t.optional(t.string()), ...ctx}),
})

// Prompts -------------------------------------------------------------------

const promptPayload = t.object({
  name: t.string(),
  description: t.optional(t.string()),
  owner: t.optional(t.string()),
  channel: t.optional(t.string()),
  variables: t.optional(t.array(t.any())),
  messages: t.array(t.object({role: t.string(), content: t.string()})),
  partials: t.optional(t.any()),
  locales: t.optional(t.any()),
  outputSchema: t.optional(t.any()),
  tools: t.optional(t.array(t.string())),
})

export const PublishPromptCommand = defineCommand({
  name: "ai.prompt.publish",
  version: 1,
  payload: t.object({
    prompt: promptPayload,
    reviewer: t.optional(t.string()),
    changelog: t.optional(t.string()),
    activate: t.optional(t.boolean()),
    retireAt: t.optional(t.string()),
    ...ctx,
  }),
})
export const ActivatePromptCommand = defineCommand({
  name: "ai.prompt.activate",
  version: 1,
  payload: t.object({name: t.string(), version: t.number(), reviewer: t.optional(t.string()), percentage: t.optional(t.number()), channel: t.optional(t.string()), ...ctx}),
})
export const DeprecatePromptCommand = defineCommand({
  name: "ai.prompt.deprecate",
  version: 1,
  payload: t.object({name: t.string(), retireAt: t.optional(t.string()), ...ctx}),
})
export const RollbackPromptCommand = defineCommand({
  name: "ai.prompt.rollback",
  version: 1,
  payload: t.object({name: t.string(), version: t.number(), ...ctx}),
})
export const LintPromptCommand = defineCommand({
  name: "ai.prompt.lint",
  version: 1,
  payload: t.object({prompt: promptPayload, ...ctx}),
})
export const DiffPromptCommand = defineQuery({
  name: "ai.prompt.diff",
  version: 1,
  payload: t.object({name: t.string(), from: t.number(), to: t.number()}),
})
export const ListPromptsQuery = defineQuery({
  name: "ai.prompt.list",
  version: 1,
  payload: t.object({name: t.optional(t.string())}),
})

// Models, routing, policies -------------------------------------------------

export const ListModelsQuery = defineQuery({
  name: "ai.models.list",
  version: 1,
  payload: t.object({provider: t.optional(t.string()), capability: t.optional(t.string())}),
})
export const ExplainModelQuery = defineQuery({
  name: "ai.models.explain",
  version: 1,
  payload: t.object({model: t.string()}),
})
export const PriceBookQuery = defineQuery({
  name: "ai.models.price",
  version: 1,
  payload: t.object({}),
})
export const ListProvidersQuery = defineQuery({
  name: "ai.providers.list",
  version: 1,
  payload: t.object({}),
})
export const ProviderHealthQuery = defineQuery({
  name: "ai.providers.health",
  version: 1,
  payload: t.object({provider: t.optional(t.string())}),
})
export const DefineRoutePolicyCommand = defineCommand({
  name: "ai.route.policy.define",
  version: 1,
  payload: t.object({
    name: t.string(),
    version: t.number(),
    rules: t.array(t.any()),
    fallback: t.array(t.string()),
    degradation: t.array(t.any()),
    ...ctx,
  }),
})
export const ListPoliciesQuery = defineQuery({
  name: "ai.policy.list",
  version: 1,
  payload: t.object({}),
})
export const ActivateKillSwitchCommand = defineCommand({
  name: "ai.policy.kill-switch.activate",
  version: 1,
  payload: t.object({scope: t.string(), target: t.optional(t.string()), reason: t.optional(t.string()), actorId: t.optional(t.string()), ...ctx}),
})
export const DeactivateKillSwitchCommand = defineCommand({
  name: "ai.policy.kill-switch.deactivate",
  version: 1,
  payload: t.object({id: t.string(), actorId: t.optional(t.string()), ...ctx}),
})

// Usage, cache, cost --------------------------------------------------------

export const UsageSummaryQuery = defineQuery({
  name: "ai.usage.summary",
  version: 1,
  payload: t.object({tenantId: t.optional(t.string())}),
})
export const ListUsageQuery = defineQuery({
  name: "ai.usage.list",
  version: 1,
  payload: t.object({tenantId: t.optional(t.string()), model: t.optional(t.string()), provider: t.optional(t.string()), from: t.optional(t.string()), to: t.optional(t.string()), limit: t.optional(t.number()), offset: t.optional(t.number())}),
})
export const ExportUsageQuery = defineQuery({
  name: "ai.usage.export",
  version: 1,
  payload: t.object({tenantId: t.optional(t.string()), from: t.optional(t.string()), to: t.optional(t.string()), format: t.optional(t.string())}),
})
export const ForecastCostQuery = defineQuery({
  name: "ai.cost.forecast",
  version: 1,
  payload: t.object({tenantId: t.optional(t.string())}),
})
export const CacheStatsQuery = defineQuery({
  name: "ai.cache.stats",
  version: 1,
  payload: t.object({}),
})
export const PurgeCacheCommand = defineCommand({
  name: "ai.cache.purge",
  version: 1,
  payload: t.object({...ctx, model: t.optional(t.string()), promptVersion: t.optional(t.string())}),
})

// Evals and experiments -----------------------------------------------------

export const CreateDatasetCommand = defineCommand({
  name: "ai.eval.dataset.create",
  version: 1,
  payload: t.object({
    name: t.string(),
    cases: t.array(t.any()),
    defaultScorers: t.optional(t.array(t.string())),
    threshold: t.optional(t.number()),
    pii: t.optional(t.string()),
    ...ctx,
  }),
})
export const RunEvalCommand = defineCommand({
  name: "ai.eval.run",
  version: 1,
  payload: t.object({
    dataset: t.string(),
    model: t.optional(t.string()),
    provider: t.optional(t.string()),
    promptName: t.optional(t.string()),
    promptVersion: t.optional(t.number()),
    seed: t.optional(t.number()),
    budget: t.optional(t.number()),
    baselineId: t.optional(t.string()),
    judgeAgreement: t.optional(t.number()),
    ...ctx,
  }),
})
export const ListEvalsQuery = defineQuery({
  name: "ai.eval.list",
  version: 1,
  payload: t.object({limit: t.optional(t.number())}),
})
export const EvalReportQuery = defineQuery({
  name: "ai.eval.report",
  version: 1,
  payload: t.object({runId: t.string()}),
})
export const CreateExperimentCommand = defineCommand({
  name: "ai.experiment.create",
  version: 1,
  payload: t.object({name: t.string(), kind: t.string(), variants: t.array(t.any()), stopOn: t.optional(t.any()), ...ctx}),
})
export const StartExperimentCommand = defineCommand({
  name: "ai.experiment.start",
  version: 1,
  payload: t.object({name: t.string(), ...ctx}),
})
export const StopExperimentCommand = defineCommand({
  name: "ai.experiment.stop",
  version: 1,
  payload: t.object({name: t.string(), reason: t.string(), ...ctx}),
})
export const AssignExperimentQuery = defineQuery({
  name: "ai.experiment.assign",
  version: 1,
  payload: t.object({name: t.string(), principalId: t.optional(t.string()), tenantId: t.optional(t.string())}),
})
export const ListExperimentsQuery = defineQuery({
  name: "ai.experiment.list",
  version: 1,
  payload: t.object({}),
})

// Batches -------------------------------------------------------------------

export const SubmitBatchCommand = defineCommand({
  name: "ai.batch.submit",
  version: 1,
  payload: t.object({
    name: t.string(),
    model: t.string(),
    provider: t.string(),
    items: t.array(t.any()),
    expiresAt: t.optional(t.string()),
    ...ctx,
  }),
})
export const ProcessBatchCommand = defineCommand({
  name: "ai.batch.process",
  version: 1,
  payload: t.object({jobId: t.string(), maxItems: t.optional(t.number()), ...ctx}),
})
export const CancelBatchCommand = defineCommand({
  name: "ai.batch.cancel",
  version: 1,
  payload: t.object({jobId: t.string(), ...ctx}),
})
export const ListBatchesQuery = defineQuery({
  name: "ai.batch.list",
  version: 1,
  payload: t.object({}),
})
export const ExportBatchQuery = defineQuery({
  name: "ai.batch.export",
  version: 1,
  payload: t.object({jobId: t.string()}),
})

// Governance, health, feedback, compat --------------------------------------

export const HealthQuery = defineQuery({
  name: "ai.health",
  version: 1,
  payload: t.object({}),
})
export const AuditListQuery = defineQuery({
  name: "ai.audit.list",
  version: 1,
  payload: t.object({limit: t.optional(t.number())}),
})
export const ExportSubjectQuery = defineQuery({
  name: "ai.governance.dsr.export",
  version: 1,
  payload: t.object({...ctx}),
})
export const EraseSubjectCommand = defineCommand({
  name: "ai.governance.dsr.erase",
  version: 1,
  payload: t.object({...ctx}),
})
export const RecordFeedbackCommand = defineCommand({
  name: "ai.feedback.record",
  version: 1,
  payload: t.object({requestId: t.string(), rating: t.optional(t.number()), comment: t.optional(t.string()), labels: t.optional(t.array(t.string())), ...ctx}),
})
export const CompatChatCommand = defineCommand({
  name: "ai.compat.chat",
  version: 1,
  payload: t.object({body: t.any(), ...ctx}),
})
export const CompatEmbeddingsCommand = defineCommand({
  name: "ai.compat.embeddings",
  version: 1,
  payload: t.object({body: t.any(), ...ctx}),
})
export const CompatModelsQuery = defineQuery({
  name: "ai.compat.models",
  version: 1,
  payload: t.object({}),
})
