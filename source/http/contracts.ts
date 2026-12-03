import {t} from "raiton/contracts"

const message = t.object({
  role: t.string(),
  content: t.string(),
  name: t.optional(t.string()),
  toolCallId: t.optional(t.string()),
  origin: t.optional(t.string()),
})

export const ChatBody = t.object({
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
})

export const EmbedBody = t.object({
  provider: t.optional(t.string()),
  model: t.optional(t.string()),
  input: t.any(),
  dimensions: t.optional(t.number()),
  normalize: t.optional(t.boolean()),
  cache: t.optional(t.boolean()),
})

export const RerankBody = t.object({
  provider: t.optional(t.string()),
  model: t.optional(t.string()),
  query: t.string(),
  documents: t.array(t.string()),
  topN: t.optional(t.number()),
})

export const ImageBody = t.object({
  provider: t.optional(t.string()),
  model: t.optional(t.string()),
  prompt: t.string(),
  size: t.optional(t.string()),
  quality: t.optional(t.string()),
  n: t.optional(t.number()),
})

export const TranscribeBody = t.object({
  provider: t.optional(t.string()),
  model: t.optional(t.string()),
  audio: t.any(),
  language: t.optional(t.string()),
  timestamps: t.optional(t.boolean()),
  diarization: t.optional(t.boolean()),
})

export const SpeechBody = t.object({
  provider: t.optional(t.string()),
  model: t.optional(t.string()),
  text: t.string(),
  voice: t.optional(t.string()),
  format: t.optional(t.string()),
  speed: t.optional(t.number()),
})

export const ModerateBody = t.object({
  provider: t.optional(t.string()),
  model: t.optional(t.string()),
  text: t.string(),
})

export const PromptBody = t.object({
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
  reviewer: t.optional(t.string()),
  activate: t.optional(t.boolean()),
})

export const ActivatePromptBody = t.object({version: t.number(), reviewer: t.optional(t.string()), percentage: t.optional(t.number()), channel: t.optional(t.string())})
export const DeprecatePromptBody = t.object({retireAt: t.optional(t.string())})
export const RollbackPromptBody = t.object({version: t.number()})
export const LintPromptBody = t.object({
  name: t.string(),
  variables: t.optional(t.array(t.any())),
  messages: t.array(t.object({role: t.string(), content: t.string()})),
  partials: t.optional(t.any()),
  outputSchema: t.optional(t.any()),
})

export const CachePurgeBody = t.object({tenantId: t.optional(t.string()), model: t.optional(t.string()), promptVersion: t.optional(t.string())})
export const KillSwitchBody = t.object({scope: t.string(), target: t.optional(t.string()), reason: t.optional(t.string())})
export const DatasetBody = t.object({name: t.string(), cases: t.array(t.any()), defaultScorers: t.optional(t.array(t.string())), threshold: t.optional(t.number()), pii: t.optional(t.string())})
export const EvalBody = t.object({dataset: t.string(), model: t.optional(t.string()), provider: t.optional(t.string()), promptName: t.optional(t.string()), promptVersion: t.optional(t.number()), seed: t.optional(t.number()), budget: t.optional(t.number()), baselineId: t.optional(t.string())})
export const ExperimentBody = t.object({name: t.string(), kind: t.string(), variants: t.array(t.any()), stopOn: t.optional(t.any())})
export const ExperimentStopBody = t.object({reason: t.string()})
export const BatchBody = t.object({name: t.string(), model: t.string(), provider: t.string(), items: t.array(t.any()), idempotencyKey: t.optional(t.string())})
export const FeedbackBody = t.object({requestId: t.string(), rating: t.optional(t.number()), comment: t.optional(t.string()), labels: t.optional(t.array(t.string()))})

export const View = t.any()
