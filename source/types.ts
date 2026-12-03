/**
 * Public domain types of @raiton/ai.
 *
 * The module is provider-, ORM- and UI-agnostic. These types are the canonical
 * model consumed by the core gateway, the memory adapter, the provider
 * adapters and every generated persistence adapter.
 */

// ---------------------------------------------------------------------------
// Capabilities
// ---------------------------------------------------------------------------

export const CAPABILITIES = [
  "foundation",
  "providers",
  "models",
  "routing",
  "streaming",
  "prompts",
  "tools",
  "guardrails",
  "usage",
  "cache",
  "evals",
  "experiments",
  "multimodal",
  "batches",
  "governance",
  "compat",
  "prompt-ops",
  "cost-ops",
] as const

export type CapabilityId = (typeof CAPABILITIES)[number]

export const CAPABILITY_CODES = {
  foundation: "001",
  providers: "002",
  models: "003",
  routing: "004",
  streaming: "005",
  prompts: "006",
  tools: "007",
  guardrails: "008",
  usage: "009",
  cache: "010",
  evals: "011",
  experiments: "012",
  multimodal: "013",
  batches: "014",
  governance: "015",
  compat: "016",
  "prompt-ops": "017",
  "cost-ops": "018",
} as const

export type CapabilityCode = (typeof CAPABILITY_CODES)[CapabilityId]
export type CapabilityInput = CapabilityId | CapabilityCode | string

export interface CapabilityDefinition {
  id: CapabilityId
  code: CapabilityCode
  label: string
  summary: string
  requires: readonly CapabilityId[]
  aliases: readonly string[]
  service: string | null
}

export const CAPABILITY_DEFINITIONS: readonly CapabilityDefinition[] = [
  {
    id: "foundation",
    code: "001",
    label: "Socle et configuration",
    summary: "Noyau, configuration, adaptateur de persistance, plugin Raiton, CQRS, événements, files et diagnostic.",
    requires: [],
    aliases: ["core", "socle", "base"],
    service: "AiKernel",
  },
  {
    id: "providers",
    code: "002",
    label: "Fournisseurs",
    summary: "Contrat ProviderAdapter, fake provider déterministe et connecteurs HTTP allowlistés.",
    requires: ["foundation"],
    aliases: ["provider", "connectors", "connecteurs"],
    service: "ProviderRegistry",
  },
  {
    id: "models",
    code: "003",
    label: "Modèles",
    summary: "Catalogue versionné et signé : capacités, limites, modalités, alias, tarifs et retrait.",
    requires: ["foundation", "providers"],
    aliases: ["catalog", "catalogue", "model"],
    service: "ModelCatalog",
  },
  {
    id: "routing",
    code: "004",
    label: "Routage",
    summary: "Sélection par contraintes, coût, latence, qualité et résidence ; fallback, dégradation et explication.",
    requires: ["foundation", "providers", "models"],
    aliases: ["router", "route", "policy"],
    service: "Router",
  },
  {
    id: "streaming",
    code: "005",
    label: "Streaming",
    summary: "Sessions SSE rejouables, événements typés, reprise, annulation, backpressure et coût partiel.",
    requires: ["foundation", "models"],
    aliases: ["stream", "sse", "websocket"],
    service: "StreamManager",
  },
  {
    id: "prompts",
    code: "006",
    label: "Prompts",
    summary: "Prompts immuables, variables typées, partials, locales, A/B, revue, signature et rollback.",
    requires: ["foundation", "models"],
    aliases: ["prompt", "templates"],
    service: "PromptService",
  },
  {
    id: "tools",
    code: "007",
    label: "Outils",
    summary: "Function calling, appels parallèles et validation ; la gateway n'exécute jamais les outils.",
    requires: ["foundation", "prompts"],
    aliases: ["tool", "function-calling", "tools"],
    service: "ToolService",
  },
  {
    id: "guardrails",
    code: "008",
    label: "Guardrails",
    summary: "PII, injection directe et indirecte, modération, sortie sûre, modes de défaillance et preuves.",
    requires: ["foundation", "prompts"],
    aliases: ["guardrail", "security", "pii", "moderation"],
    service: "GuardrailService",
  },
  {
    id: "usage",
    code: "009",
    label: "Usage et coût",
    summary: "Registre append-only, quotas, budgets, réservations atomiques, réconciliation et refacturation.",
    requires: ["foundation", "providers"],
    aliases: ["cost", "billing", "quota", "usage"],
    service: "UsageService",
  },
  {
    id: "cache",
    code: "010",
    label: "Cache",
    summary: "Cache exact et sémantique opt-in, clé canonique, invalidation, intégrité et single-flight.",
    requires: ["foundation", "models"],
    aliases: ["caching"],
    service: "CacheService",
  },
  {
    id: "evals",
    code: "011",
    label: "Évaluations",
    summary: "Datasets versionnés, scorers déterministes, juges calibrés, comparaisons statistiques et portes CI.",
    requires: ["foundation", "prompts"],
    aliases: ["eval", "evaluation", "quality"],
    service: "EvalService",
  },
  {
    id: "experiments",
    code: "012",
    label: "Expériences",
    summary: "A/B, canary, shadow, exposition stable et arrêt automatique sur garde-fou.",
    requires: ["foundation", "evals", "routing"],
    aliases: ["experiment", "ab", "canary", "shadow"],
    service: "ExperimentService",
  },
  {
    id: "multimodal",
    code: "013",
    label: "Multimodal",
    summary: "Vision, images, transcription, synthèse vocale et repli explicite.",
    requires: ["foundation", "models"],
    aliases: ["vision", "image", "audio", "speech"],
    service: "MultimodalService",
  },
  {
    id: "batches",
    code: "014",
    label: "Lots",
    summary: "Traitements asynchrones par lots avec manifeste, reprise, annulation et réconciliation.",
    requires: ["foundation", "providers", "usage"],
    aliases: ["batch", "batch-jobs"],
    service: "BatchService",
  },
  {
    id: "governance",
    code: "015",
    label: "Gouvernance",
    summary: "Résidence, BYOK, allowlist, classification, rétention, DSR, audit et kill switch.",
    requires: ["foundation"],
    aliases: ["policy", "residency", "byok", "audit"],
    service: "GovernanceService",
  },
  {
    id: "compat",
    code: "016",
    label: "Compatibilité OpenAI",
    summary: "Endpoint compatible OpenAI avec les mêmes gardes, auth, quotas et routage.",
    requires: ["foundation", "routing", "guardrails"],
    aliases: ["openai-compat", "compatibility"],
    service: "CompatService",
  },
  {
    id: "prompt-ops",
    code: "017",
    label: "Prompt Ops",
    summary: "Lint, diff, playground, estimation de coût et comparaison de versions.",
    requires: ["foundation", "prompts"],
    aliases: ["promptops", "playground", "lint"],
    service: "PromptOps",
  },
  {
    id: "cost-ops",
    code: "018",
    label: "Cost Ops",
    summary: "Prévision, alertes de dérive, refacturation et export.",
    requires: ["foundation", "usage"],
    aliases: ["costops", "forecast", "chargeback"],
    service: "CostOps",
  },
] as const

export const CAPABILITY_BY_CODE: Record<CapabilityCode, CapabilityId> = Object.fromEntries(
  CAPABILITY_DEFINITIONS.map(definition => [definition.code, definition.id]),
) as Record<CapabilityCode, CapabilityId>

export function capabilityDefinition(id: CapabilityId): CapabilityDefinition {
  return CAPABILITY_DEFINITIONS.find(definition => definition.id === id) as CapabilityDefinition
}

// ---------------------------------------------------------------------------
// Primitive contracts
// ---------------------------------------------------------------------------

export type TenantMode = "single" | "multi" | "hybrid"
export type ProviderKind =
  | "fake"
  | "openai"
  | "anthropic"
  | "google"
  | "mistral"
  | "azure"
  | "bedrock"
  | "ollama"
  | "openai-compatible"
export type CapabilityKind = "chat" | "embed" | "rerank" | "image" | "transcribe" | "speech" | "moderate" | "vision"
export type MessageRole = "system" | "user" | "assistant" | "tool"
export type ContentOrigin = "user" | "tool" | "retrieval" | "system" | "web" | "assistant"
export type ProviderStatus = "active" | "disabled" | "degraded"
export type RequestStatus = "pending" | "running" | "succeeded" | "failed" | "cancelled"
export type StreamState = "open" | "closed" | "cancelled" | "failed"
export type GuardrailAction = "allow" | "mask" | "tokenize" | "block" | "flag" | "terminate"
export type GuardrailMode = "enforce" | "observe" | "off"
export type FailureMode = "fail-closed" | "fail-open"
export type PromptStatus = "draft" | "review" | "active" | "deprecated" | "retired"
export type PriceUnit = "token" | "input-token" | "output-token" | "image" | "second" | "character" | "request" | "megapixel"
export type EvalStatus = "queued" | "running" | "passed" | "failed" | "inconclusive" | "cancelled"
export type ExperimentStatus = "draft" | "running" | "stopped" | "completed"

export interface BaseRecord {
  id: string
  createdAt: string
  updatedAt: string
  deletedAt?: string | null
}

export interface RepositoryQuery {
  limit?: number
  offset?: number
  orderBy?: string
  order?: "asc" | "desc"
}

export interface Repository<T extends BaseRecord> {
  findById(id: string): Promise<T | null>
  findOne(where: Partial<T>): Promise<T | null>
  findMany(where?: Partial<T>, query?: RepositoryQuery): Promise<T[]>
  count(where?: Partial<T>): Promise<number>
  create(data: Omit<T, "id" | "createdAt" | "updatedAt"> & Partial<Pick<T, "id" | "createdAt" | "updatedAt">>): Promise<T>
  update(id: string, patch: Partial<T>): Promise<T | null>
  delete(id: string): Promise<boolean>
  clear?(): Promise<void>
}

export interface Page<T> {
  items: T[]
  total: number
  limit: number
  offset: number
}

// ---------------------------------------------------------------------------
// Provider contracts
// ---------------------------------------------------------------------------

export interface ProviderWireMessage {
  role: MessageRole
  content: string
  name?: string
  toolCallId?: string
  origin?: ContentOrigin
}

export interface ProviderToolSchema {
  name: string
  description?: string
  inputSchema: Record<string, unknown>
  strict?: boolean
}

export interface ProviderToolCall {
  id: string
  name: string
  arguments: Record<string, unknown> | string
}

export interface ChatRequest {
  model: string
  messages: ProviderWireMessage[]
  temperature?: number
  maxTokens?: number
  topP?: number
  stop?: string[]
  stream?: boolean
  seed?: number
  tools?: ProviderToolSchema[]
  toolChoice?: "auto" | "none" | "required" | {name: string}
  responseSchema?: Record<string, unknown>
  metadata?: Record<string, unknown>
  /** Cancellation signal propagated to the provider transport. */
  signal?: AbortSignal
}

export interface ProviderUsage {
  inputTokens: number
  outputTokens: number
  cacheReadTokens?: number
  cacheWriteTokens?: number
  reasoningTokens?: number
  units?: number
}

export interface ChatResponse {
  id: string
  model: string
  content: string
  finishReason: "stop" | "length" | "tool_calls" | "content_filter" | "error"
  toolCalls?: ProviderToolCall[]
  usage: ProviderUsage
  raw?: unknown
}

export interface EmbeddingRequest {
  model: string
  input: string | string[]
  dimensions?: number
  normalize?: boolean
}

export interface EmbeddingResponse {
  model: string
  embeddings: number[][]
  dimensions: number
  normalized: boolean
  usage: ProviderUsage
}

export interface RerankRequest {
  model: string
  query: string
  documents: string[]
  topN?: number
}

export interface RerankResponse {
  model: string
  results: Array<{index: number; score: number; document: string}>
  usage: ProviderUsage
}

export interface ImageRequest {
  model: string
  prompt: string
  size?: string
  quality?: string
  n?: number
  source?: {url?: string; base64?: string; storageRef?: string}
}

export interface ImageResponse {
  model: string
  images: Array<{url?: string; base64?: string; storageRef?: string; contentType: string}>
  usage: ProviderUsage
  generated: true
}

export interface TranscriptionRequest {
  model: string
  audio: {url?: string; base64?: string; storageRef?: string}
  language?: string
  timestamps?: boolean
  diarization?: boolean
}

export interface TranscriptionResponse {
  model: string
  text: string
  language?: string
  durationSeconds?: number
  segments?: Array<{start: number; end: number; text: string; speaker?: string}>
  usage: ProviderUsage
}

export interface SpeechRequest {
  model: string
  text: string
  voice?: string
  format?: string
  speed?: number
}

export interface SpeechResponse {
  model: string
  audio: {url?: string; base64?: string; storageRef?: string; contentType: string}
  usage: ProviderUsage
}

export interface ModerationRequest {
  model: string
  input: string | string[]
}

export interface ModerationResponse {
  model: string
  flagged: boolean
  categories: Record<string, boolean>
  scores: Record<string, number>
  usage: ProviderUsage
}

/** One typed SSE event emitted by a provider or by the gateway. */
export interface StreamEvent {
  id: string
  type: "start" | "delta" | "tool_call_delta" | "usage" | "end" | "error" | "heartbeat"
  data: Record<string, unknown>
}

export interface ProviderCapabilities {
  chat: boolean
  embed: boolean
  rerank: boolean
  image: boolean
  transcribe: boolean
  speech: boolean
  moderate: boolean
  vision: boolean
  tools: boolean
  structuredOutputs: boolean
  streaming: boolean
}

export interface ProviderAdapter {
  readonly kind: ProviderKind
  readonly name: string
  readonly capabilities: ProviderCapabilities
  readonly residency: string
  chat(request: ChatRequest): Promise<ChatResponse>
  stream?(request: ChatRequest): AsyncIterable<StreamEvent>
  embed?(request: EmbeddingRequest): Promise<EmbeddingResponse>
  rerank?(request: RerankRequest): Promise<RerankResponse>
  image?(request: ImageRequest): Promise<ImageResponse>
  transcribe?(request: TranscriptionRequest): Promise<TranscriptionResponse>
  speech?(request: SpeechRequest): Promise<SpeechResponse>
  moderate?(request: ModerationRequest): Promise<ModerationResponse>
  health?(): Promise<ProviderHealthReport>
}

export interface ProviderHealthReport {
  status: "healthy" | "degraded" | "unhealthy"
  latencyMs?: number
  message?: string
}

export interface FakeScriptStep {
  content?: string
  finishReason?: ChatResponse["finishReason"]
  toolCalls?: ProviderToolCall[]
  error?: {code: string; status?: number; retryable?: boolean}
  delayMs?: number
}

export interface FakeProviderOptions {
  model?: string
  latencyMs?: number
  failTimes?: number
  error?: {code: string; status?: number; retryable?: boolean}
  script?: FakeScriptStep[]
  embeddings?: number
}

// ---------------------------------------------------------------------------
// Catalog
// ---------------------------------------------------------------------------

export interface ModelCapabilities {
  chat: boolean
  embed: boolean
  rerank: boolean
  image: boolean
  vision: boolean
  transcribe: boolean
  speech: boolean
  moderate: boolean
  tools: boolean
  structuredOutputs: boolean
  streaming: boolean
}

export interface ModelPrice {
  unit: PriceUnit
  amount: number
  currency: string
  effectiveFrom: string
  cacheReadAmount?: number
  cacheWriteAmount?: number
  batchAmount?: number
}

export interface Model extends BaseRecord {
  name: string
  provider: string
  modelId: string
  displayName: string
  capabilities: ModelCapabilities
  contextWindow: number
  maxOutputTokens: number
  modalities: string[]
  prices: ModelPrice[]
  quality?: number
  latencyP95Ms?: number
  residency?: string[]
  retirementDate?: string | null
  replacement?: string | null
  signedHash?: string | null
  source: "builtin" | "synced" | "local"
}

export interface ModelAlias extends BaseRecord {
  alias: string
  target: string
  policy?: string | null
  description?: string | null
}

// ---------------------------------------------------------------------------
// Routing
// ---------------------------------------------------------------------------

export interface RouteCandidate {
  modelId: string
  provider: string
  score: number
  estimatedCost: number
  estimatedLatencyMs: number
  constraintsSatisfied: string[]
}

export interface RouteDecision extends BaseRecord {
  requestId: string
  tenantId?: string | null
  capability: CapabilityKind
  policy: string
  policyVersion: number
  candidates: RouteCandidate[]
  selected: string
  provider: string
  reason: string
  estimatedCost: number
  currency: string
  fallback: string[]
  degraded: boolean
  degradation?: string | null
  constraints: Record<string, unknown>
  explainedAt: string
}

export interface RouteRule {
  capability?: CapabilityKind
  models?: string[]
  providers?: string[]
  requireTools?: boolean
  requireStructuredOutputs?: boolean
  maxCost?: number
  maxLatencyMs?: number
  residency?: string[]
  minContext?: number
  weightCost?: number
  weightLatency?: number
  weightQuality?: number
}

export interface RoutePolicy extends BaseRecord {
  name: string
  version: number
  rules: RouteRule[]
  fallback: string[]
  degradation: Array<{from: string; to: string; reason: string}>
  signedHash?: string | null
}

// ---------------------------------------------------------------------------
// Requests, usage, quotas
// ---------------------------------------------------------------------------

export interface AiRequest extends BaseRecord {
  tenantId?: string | null
  principalId?: string | null
  organizationId?: string | null
  keyId?: string | null
  capability: CapabilityKind
  provider?: string | null
  model?: string | null
  promptVersion?: string | null
  status: RequestStatus
  idempotencyKey?: string | null
  payloadHash?: string | null
  routeDecisionId?: string | null
  streamSessionId?: string | null
  correlationId?: string | null
  errorCode?: string | null
}

export interface UsageRecord extends BaseRecord {
  requestId: string
  tenantId?: string | null
  principalId?: string | null
  organizationId?: string | null
  keyId?: string | null
  provider: string
  model: string
  capability: CapabilityKind
  promptVersion?: string | null
  inputTokens: number
  outputTokens: number
  cacheReadTokens: number
  cacheWriteTokens: number
  reasoningTokens: number
  units: number
  latencyMs: number
  status: "succeeded" | "failed" | "partial" | "cached"
  priceFingerprint: string
  currency: string
  amount: number
  avoidedCost: number
  reconciled?: "pending" | "matched" | "mismatch" | "not-applicable"
}

export interface PriceBook extends BaseRecord {
  name: string
  version: number
  currency: string
  effectiveFrom: string
  source: string
  fingerprint: string
  prices: Array<{model: string; price: ModelPrice}>
}

export interface Quota extends BaseRecord {
  tenantId?: string | null
  principalId?: string | null
  keyId?: string | null
  dimension: "tokens" | "cost" | "requests" | "concurrency"
  limit: number
  window: "minute" | "hour" | "day" | "month" | "total"
  windowStart: string
  used: number
  hard: boolean
}

export interface BudgetReservation extends BaseRecord {
  requestId: string
  tenantId?: string | null
  quotaId?: string | null
  dimension: "tokens" | "cost"
  amount: number
  currency: string
  status: "reserved" | "settled" | "refunded" | "expired"
  expiresAt: string
  settledAmount?: number | null
}

export interface IdempotencyRecord extends BaseRecord {
  key: string
  tenantId?: string | null
  scope: string
  payloadHash: string
  result?: Record<string, unknown> | null
  status: "in-flight" | "completed"
}

// ---------------------------------------------------------------------------
// Prompts and tools
// ---------------------------------------------------------------------------

export interface PromptVariable {
  name: string
  type: "string" | "number" | "boolean" | "object" | "array"
  required: boolean
  description?: string
  default?: unknown
  minLength?: number
  maxLength?: number
  enum?: unknown[]
}

export interface PromptMessage {
  role: MessageRole
  content: string
}

export interface PromptTemplate extends BaseRecord {
  name: string
  description?: string | null
  owner?: string | null
  channel?: string | null
  variables: PromptVariable[]
  messages: PromptMessage[]
  partials?: Record<string, string>
  locales?: Record<string, PromptMessage[]>
  outputSchema?: Record<string, unknown> | null
  tools?: string[]
  versionPolicy?: "fixed" | "active" | "ab"
}

export interface PromptVersion extends BaseRecord {
  templateId: string
  name: string
  version: number
  hash: string
  signature: string
  content: {
    variables: PromptVariable[]
    messages: PromptMessage[]
    partials: Record<string, string>
    locales: Record<string, PromptMessage[]>
    outputSchema: Record<string, unknown> | null
    tools: string[]
  }
  status: PromptStatus
  owner?: string | null
  reviewer?: string | null
  reviewedAt?: string | null
  activatedAt?: string | null
  deprecatedAt?: string | null
  retireAt?: string | null
  changelog?: string | null
  rollout?: {channel?: string; tenantId?: string | null; percentage: number}
  evalRunId?: string | null
}

export interface RenderedPrompt {
  version: PromptVersion
  messages: ProviderWireMessage[]
  outputSchema: Record<string, unknown> | null
  tools: string[]
  warnings: string[]
}

export interface ToolDefinition extends BaseRecord {
  name: string
  description: string
  inputSchema: Record<string, unknown>
  strict: boolean
  sideEffect: "none" | "read" | "write" | "external"
  scopes: string[]
  timeoutMs: number
}

export interface ToolCall extends BaseRecord {
  requestId: string
  tool: string
  arguments: Record<string, unknown>
  valid: boolean
  parallelIndex: number
  status: "requested" | "rejected" | "invalid"
}

// ---------------------------------------------------------------------------
// Guardrails
// ---------------------------------------------------------------------------

export interface GuardrailRule {
  type: "pii" | "injection" | "moderation" | "output-schema" | "custom"
  enabled: boolean
  action: GuardrailAction
  threshold?: number
  categories?: string[]
}

export interface GuardrailPolicy extends BaseRecord {
  name: string
  version: number
  scope: {tenantId?: string | null; capability?: CapabilityKind | null; model?: string | null; prompt?: string | null}
  rules: GuardrailRule[]
  failureMode: FailureMode
  mode: GuardrailMode
  signedHash?: string | null
}

export interface GuardrailDecision extends BaseRecord {
  requestId: string
  policy: string
  policyVersion: number
  stage: "input" | "output" | "stream" | "tool"
  allowed: boolean
  action: GuardrailAction
  rule: string
  score?: number
  origin?: ContentOrigin
  findings: Array<{type: string; value?: string; masked?: string; score?: number}>
  reason?: string
}

// ---------------------------------------------------------------------------
// Cache
// ---------------------------------------------------------------------------

export interface CacheEntry extends BaseRecord {
  key: string
  tenantId?: string | null
  principalScope?: string | null
  model: string
  promptVersion?: string | null
  policyVersion?: number | null
  fingerprint: string
  provenance: "provider" | "gateway";
  inputHash?: string | null;
  vector?: number[] | null;
  payload: Record<string, unknown>;
  expiresAt: string
  hits: number
  lastHitAt?: string | null
}

// ---------------------------------------------------------------------------
// Evals and experiments
// ---------------------------------------------------------------------------

export interface EvalCase {
  id: string
  input: string
  expected?: string
  expectedSchema?: Record<string, unknown>
  scorers?: string[]
  tags?: string[]
  governance?: {containsPii?: boolean; classification?: string}
}

export interface EvalDataset extends BaseRecord {
  name: string
  version: number
  cases: EvalCase[]
  defaultScorers: string[]
  threshold: number
  pii: "none" | "synthetic" | "redacted"
  signedHash?: string | null
}

export interface EvalResult {
  caseId: string
  output: string
  scores: Record<string, number>
  cost: number
  latencyMs: number
  model: string
  promptVersion?: string | null
  trace: Record<string, unknown>
  quarantined?: boolean
}

export interface EvalRun extends BaseRecord {
  datasetId: string
  datasetVersion: number
  status: EvalStatus
  seed: number
  model: string
  provider: string
  promptVersion?: string | null
  results: EvalResult[]
  aggregate: Record<string, number>
  baselineId?: string | null
  comparison?: {
    delta: number
    confidenceInterval: [number, number]
    significant: boolean
    regressed: boolean
  } | null
  exitCode: number
  cost: number
  startedAt: string
  finishedAt?: string | null
}

export interface Experiment extends BaseRecord {
  name: string
  kind: "ab" | "canary" | "shadow"
  status: ExperimentStatus
  variants: Array<{name: string; model?: string; promptVersion?: string; weight: number}>
  assignmentKey: string
  stopOn: {qualityBelow?: number; costAbove?: number; guardrailBlocked?: boolean}
  exposures: number
  stopReason?: string | null
}

export interface Feedback extends BaseRecord {
  requestId: string
  tenantId?: string | null
  rating?: number
  comment?: string | null
  labels?: string[]
}

// ---------------------------------------------------------------------------
// Multimodal and batches
// ---------------------------------------------------------------------------

export interface MediaAsset extends BaseRecord {
  kind: "image" | "audio" | "video"
  contentType: string
  size: number
  url?: string | null
  storageRef?: string | null
  generated: boolean
  provenance: ContentOrigin
  retentionDays: number
  tenantId?: string | null
}

export interface BatchJob extends BaseRecord {
  name: string
  tenantId?: string | null
  capability: CapabilityKind
  model: string
  provider: string
  status: "queued" | "running" | "completed" | "failed" | "cancelled" | "expired"
  manifest: Array<{customId: string; input: Record<string, unknown>; status: "pending" | "succeeded" | "failed"; output?: Record<string, unknown>; errorCode?: string}>
  idempotencyKey?: string | null
  usageRecorded: number
  expiresAt: string
}

// ---------------------------------------------------------------------------
// Governance and observability
// ---------------------------------------------------------------------------

export interface SecretRef extends BaseRecord {
  name: string
  provider: string
  tenantId?: string | null
  env?: string | null
  version: number
  status: "active" | "revoked";
  byok: boolean
}

export interface AuditRecord extends BaseRecord {
  type: string
  actorId?: string | null
  tenantId?: string | null
  resource?: string | null
  decision: string
  correlationId?: string | null
  beforeHash?: string | null
  afterHash?: string | null
  occurredAt: string
  metadata?: Record<string, unknown>
}

export interface KillSwitch extends BaseRecord {
  scope: "provider" | "tenant" | "capability" | "global"
  target?: string | null
  active: boolean
  reason?: string | null
  activatedBy?: string | null
}

export interface WebhookSubscription extends BaseRecord {
  url: string
  events: string[]
  secretRef?: string | null
  status: "active" | "disabled"
  failures: number
}

// ---------------------------------------------------------------------------
// Configuration
// ---------------------------------------------------------------------------

export interface ProviderConfig {
  kind: ProviderKind
  baseUrl?: string
  apiKeyEnv?: string
  region?: string
  residency?: string
  allowlist?: string[]
  models?: string[]
  headers?: Record<string, string>
  timeoutMs?: number
  maxConcurrency?: number
  retry?: {maxAttempts: number; baseDelayMs: number; maxDelayMs: number; jitter: boolean}
}

export interface CachePolicy {
  enabled: boolean
  semantic: boolean
  ttlSeconds: number
  maxEntries: number
  semanticThreshold: number
  embeddingModel?: string
  allowCreative: boolean
}

export interface UsagePolicy {
  currency: string
  requireIdempotency: boolean
  defaultBudget?: number
  defaultTokens?: number
  reservationTtlSeconds: number
  reconciliationTolerance: number
}

export interface GuardrailConfig {
  pii: GuardrailAction
  injection: GuardrailAction
  moderation: GuardrailAction
  outputSchema: GuardrailAction
  failClosed: boolean
  captureRawContent: boolean
  rawContentTtlDays: number
}

export interface PromptPolicy {
  requireReview: boolean
  requireSignature: boolean
  repairAttempts: number
  allowedDialect: "json-schema-draft-2020-12" | "json-schema-draft-07" | "openai-strict"
}

export interface StreamingPolicy {
  heartbeatMs: number
  inactivityTimeoutMs: number
  maxBufferEvents: number
  resumeWindowSeconds: number
}

export interface GovernancePolicy {
  residency: string[]
  allowlist: string[]
  blockPrivateNetwork: boolean
  retentionDays: number
  rawRetentionDays: number
  byok: boolean
}

export interface PersistencePolicy {
  orm?: "prisma" | "drizzle" | "typeorm" | "kysely" | "sequelize" | "generic"
  dialect?: "postgres" | "mysql" | "sqlite"
  directory?: string
  tablePrefix?: string
  manifest?: string
}

export interface AiModuleConfig {
  mode: TenantMode
  capabilities: CapabilityId[]
  defaultProvider: string
  defaultModel: string
  provider: ProviderConfig
  providers: Record<string, ProviderConfig>
  routing: {policy: string; maxCostPerRequest?: number; fallback: string[]; hedge?: boolean}
  cache: CachePolicy
  usage: UsagePolicy
  guardrails: GuardrailConfig
  prompts: PromptPolicy
  streaming: StreamingPolicy
  governance: GovernancePolicy
  persistence: PersistencePolicy
  observability: {logLevel: "debug" | "info" | "warn" | "error"; captureContent: boolean}
  secrets: {providerKeyEnv: string[]; signingEnv: string; exportSigningEnv: string}
}

export interface AiModuleConfigInput extends Partial<Omit<
  AiModuleConfig,
  "capabilities" | "provider" | "providers" | "routing" | "cache" | "usage" | "guardrails" | "prompts" | "streaming" | "governance" | "persistence" | "observability" | "secrets"
>> {
  capabilities?: CapabilityInput[]
  provider?: Partial<ProviderConfig>
  providers?: Record<string, Partial<ProviderConfig>>
  routing?: Partial<AiModuleConfig["routing"]>
  cache?: Partial<CachePolicy>
  usage?: Partial<UsagePolicy>
  guardrails?: Partial<GuardrailConfig>
  prompts?: Partial<PromptPolicy>
  streaming?: Partial<StreamingPolicy>
  governance?: Partial<GovernancePolicy>
  persistence?: Partial<PersistencePolicy>
  observability?: Partial<AiModuleConfig["observability"]>
  secrets?: Partial<AiModuleConfig["secrets"]>
}

// ---------------------------------------------------------------------------
// Execution context
// ---------------------------------------------------------------------------

export interface AiContext {
  tenantId?: string | null
  principalId?: string | null
  organizationId?: string | null
  keyId?: string | null
  scopes?: string[]
  correlationId?: string | null
  requestId?: string | null
  idempotencyKey?: string | null
  locale?: string
  byokSecretRef?: string | null
}

export interface ChatInput {
  provider?: string
  model?: string
  messages?: ProviderWireMessage[]
  prompt?: string
  promptName?: string
  promptVersion?: number
  variables?: Record<string, unknown>
  tools?: string[] | Array<Omit<ToolDefinition, "id" | "createdAt" | "updatedAt">>
  toolChoice?: ChatRequest["toolChoice"]
  temperature?: number
  maxTokens?: number
  topP?: number
  stop?: string[]
  seed?: number
  responseSchema?: Record<string, unknown>
  stream?: boolean
  cache?: boolean
  explain?: boolean
  idempotencyKey?: string
}

export interface ChatResult {
  id: string
  requestId: string
  content: string
  model: string
  provider: string
  finishReason: ChatResponse["finishReason"]
  toolCalls: ToolCall[]
  usage: ProviderUsage
  cost: {amount: number; currency: string; priceFingerprint: string}
  latencyMs: number
  route?: RouteDecision
  promptVersion?: string | null
  cached: boolean
  guardrails: GuardrailDecision[]
  degraded?: string | null
  warnings: string[]
}

export interface EmbedInput {
  provider?: string
  model?: string
  input: string | string[]
  dimensions?: number
  normalize?: boolean
  cache?: boolean
  idempotencyKey?: string
}

export interface EmbedResult {
  model: string
  provider: string
  embeddings: number[][]
  dimensions: number
  normalized: boolean
  usage: ProviderUsage
  cost: {amount: number; currency: string; priceFingerprint: string}
  cached: boolean
}

export interface RerankInput {
  provider?: string
  model?: string
  query: string
  documents: string[]
  topN?: number
  idempotencyKey?: string
}

export interface AiHealthReport {
  status: "healthy" | "degraded" | "unhealthy"
  mode: TenantMode
  adapter: string
  capabilities: string[]
  contractVersion: string
  migrations: {applied: number; pending: string[]}
  providers: Array<{name: string; kind: string; status: string; latencyMs?: number; message?: string}>
  checks: Array<{name: string; status: "pass" | "warn" | "fail"; message?: string; remediation?: string}>
}

export interface AiAdapter {
  readonly name: string
  readonly capabilities: readonly CapabilityInput[]
  transaction<T>(work: () => Promise<T>): Promise<T>
  providers: Repository<Provider>
  providerHealth: Repository<ProviderHealth>
  models: Repository<Model>
  aliases: Repository<ModelAlias>
  priceBooks: Repository<PriceBook>
  routePolicies: Repository<RoutePolicy>
  routeDecisions: Repository<RouteDecision>
  requests: Repository<AiRequest>
  streamSessions: Repository<StreamSession>
  secretRefs: Repository<SecretRef>
  promptTemplates: Repository<PromptTemplate>
  promptVersions: Repository<PromptVersion>
  completions: Repository<Completion>
  toolDefinitions: Repository<ToolDefinition>
  toolCalls: Repository<ToolCall>
  usageRecords: Repository<UsageRecord>
  reservations: Repository<BudgetReservation>
  quotas: Repository<Quota>
  guardrailPolicies: Repository<GuardrailPolicy>
  guardrailDecisions: Repository<GuardrailDecision>
  cacheEntries: Repository<CacheEntry>
  evalDatasets: Repository<EvalDataset>
  evalRuns: Repository<EvalRun>
  experiments: Repository<Experiment>
  feedback: Repository<Feedback>
  auditRecords: Repository<AuditRecord>
  mediaAssets: Repository<MediaAsset>
  batchJobs: Repository<BatchJob>
  webhooks: Repository<WebhookSubscription>
  idempotencyRecords: Repository<IdempotencyRecord>
  killSwitches: Repository<KillSwitch>
}

export interface Provider extends BaseRecord {
  name: string
  kind: ProviderKind
  status: ProviderStatus
  baseUrl?: string | null
  region?: string | null
  residency?: string | null
  capabilities: ProviderCapabilities
  models: string[]
  allowlist: string[]
  retry: {maxAttempts: number; baseDelayMs: number; maxDelayMs: number; jitter: boolean}
  lastCheckedAt?: string | null
}

export interface ProviderHealth extends BaseRecord {
  provider: string
  status: "healthy" | "degraded" | "unhealthy"
  latencyMs?: number
  errorRate: number
  circuit: "closed" | "open" | "half-open"
  checkedAt: string
  message?: string | null
}

export interface StreamSession extends BaseRecord {
  requestId: string
  tenantId?: string | null
  state: StreamState
  lastEventId: number
  buffer: StreamEvent[]
  expiresAt: string
  cancelledAt?: string | null
  partial: boolean
}

export interface Completion extends BaseRecord {
  requestId: string
  provider: string
  model: string
  capability: CapabilityKind
  inputRef?: string | null
  outputRef?: string | null
  inputHash?: string | null
  outputHash?: string | null
  parameters: Record<string, unknown>
  latencyMs: number
  status: "succeeded" | "failed" | "partial"
  trace?: Record<string, unknown> | null
}

export interface AiErrorBody {
  error: true
  code: string
  status: number
  message: string
  retryable: boolean
  remediation?: string
  docsUrl?: string
  details?: Record<string, unknown>
}
