import type {CapabilityId} from "../types.ts"

export const MODEL_VERSION = 1
export const GENERATOR_VERSION = "0.1.0"

export type EntityScope = "G" | "T" | "O"
export type FieldType = "uuid" | "string" | "text" | "number" | "boolean" | "timestamp" | "json" | "enum"

export interface CanonicalField {
  name: string
  type: FieldType
  nullable?: boolean
  unique?: boolean
  index?: boolean
  reference?: string
  sensitivity?: "public" | "personal" | "hashed" | "encrypted"
  default?: string | number | boolean | null
}

export interface CanonicalEntity {
  name: string
  table: string
  capability: CapabilityId
  scope: EntityScope
  softDelete: boolean
  appendOnly?: boolean
  fields: CanonicalField[]
  constraints: string[]
  indexes: string[]
  dependencies: string[]
}

function field(name: string, type: FieldType, options: Partial<CanonicalField> = {}): CanonicalField {
  return {name, type, ...options}
}

function base(): CanonicalField[] {
  return [
    field("id", "uuid", {unique: true}),
    field("created_at", "timestamp"),
    field("updated_at", "timestamp"),
  ]
}

function tenant(): CanonicalField[] {
  return [field("tenant_id", "uuid", {nullable: true, index: true})]
}

function entity(
  name: string,
  table: string,
  capability: CapabilityId,
  scope: EntityScope,
  fields: CanonicalField[],
  options: Partial<CanonicalEntity> = {},
): CanonicalEntity {
  const tenantFields = scope === "T" || scope === "O" ? tenant() : []
  const organizationFields = scope === "O" ? [field("organization_id", "uuid", {nullable: true, index: true})] : []
  return {
    name,
    table,
    capability,
    scope,
    softDelete: options.softDelete ?? true,
    appendOnly: options.appendOnly ?? false,
    fields: [...base(), ...tenantFields, ...organizationFields, ...fields],
    constraints: options.constraints ?? [],
    indexes: options.indexes ?? [],
    dependencies: options.dependencies ?? [],
  }
}

export const CANONICAL_ENTITIES: CanonicalEntity[] = [
  entity("AiProvider", "ai_provider", "providers", "G", [
    field("name", "string", {unique: true}),
    field("kind", "enum"),
    field("status", "enum"),
    field("base_url", "string", {nullable: true}),
    field("region", "string", {nullable: true}),
    field("residency", "string", {nullable: true}),
    field("capabilities", "json"),
    field("models", "json"),
    field("allowlist", "json"),
    field("retry", "json"),
    field("last_checked_at", "timestamp", {nullable: true}),
  ]),
  entity("AiProviderHealth", "ai_provider_health", "providers", "T", [
    field("provider", "string", {index: true}),
    field("status", "enum"),
    field("latency_ms", "number", {nullable: true}),
    field("error_rate", "number"),
    field("circuit", "enum"),
    field("checked_at", "timestamp"),
    field("message", "text", {nullable: true}),
  ], {appendOnly: true}),
  entity("AiModel", "ai_model", "models", "G", [
    field("name", "string", {unique: true}),
    field("provider", "string", {index: true}),
    field("model_id", "string", {index: true}),
    field("display_name", "string"),
    field("capabilities", "json"),
    field("context_window", "number"),
    field("max_output_tokens", "number"),
    field("modalities", "json"),
    field("prices", "json"),
    field("quality", "number", {nullable: true}),
    field("latency_p95_ms", "number", {nullable: true}),
    field("residency", "json", {nullable: true}),
    field("retirement_date", "timestamp", {nullable: true}),
    field("replacement", "string", {nullable: true}),
    field("signed_hash", "string", {nullable: true}),
    field("source", "enum"),
  ], {constraints: ["uq(provider, model_id)"]}),
  entity("AiModelAlias", "ai_model_alias", "models", "G", [
    field("alias", "string", {unique: true}),
    field("target", "string", {index: true}),
    field("policy", "string", {nullable: true}),
    field("description", "text", {nullable: true}),
  ]),
  entity("AiPriceBook", "ai_price_book", "models", "G", [
    field("name", "string", {index: true}),
    field("version", "number"),
    field("currency", "string"),
    field("effective_from", "timestamp"),
    field("source", "string"),
    field("fingerprint", "string"),
    field("prices", "json"),
  ], {constraints: ["uq(name, version)"]}),
  entity("AiRoutePolicy", "ai_route_policy", "routing", "G", [
    field("name", "string", {unique: true}),
    field("version", "number"),
    field("rules", "json"),
    field("fallback", "json"),
    field("degradation", "json"),
    field("signed_hash", "string", {nullable: true}),
  ]),
  entity("AiRouteDecision", "ai_route_decision", "routing", "T", [
    field("request_id", "uuid", {index: true}),
    field("capability", "enum"),
    field("policy", "string"),
    field("policy_version", "number"),
    field("candidates", "json"),
    field("selected", "string"),
    field("provider", "string"),
    field("reason", "text"),
    field("estimated_cost", "number"),
    field("currency", "string"),
    field("fallback", "json"),
    field("degraded", "boolean"),
    field("degradation", "string", {nullable: true}),
    field("constraints", "json"),
    field("explained_at", "timestamp"),
  ], {appendOnly: true}),
  entity("AiRequest", "ai_request", "foundation", "T", [
    field("principal_id", "uuid", {nullable: true, index: true}),
    field("organization_id", "uuid", {nullable: true}),
    field("key_id", "uuid", {nullable: true}),
    field("capability", "enum"),
    field("provider", "string", {nullable: true}),
    field("model", "string", {nullable: true}),
    field("prompt_version", "string", {nullable: true}),
    field("status", "enum"),
    field("idempotency_key", "string", {nullable: true, index: true}),
    field("payload_hash", "string", {nullable: true}),
    field("route_decision_id", "uuid", {nullable: true}),
    field("stream_session_id", "uuid", {nullable: true}),
    field("correlation_id", "string", {nullable: true}),
    field("error_code", "string", {nullable: true}),
  ]),
  entity("AiStreamSession", "ai_stream_session", "streaming", "T", [
    field("request_id", "uuid", {index: true}),
    field("state", "enum"),
    field("last_event_id", "number"),
    field("buffer", "json"),
    field("expires_at", "timestamp"),
    field("cancelled_at", "timestamp", {nullable: true}),
    field("partial", "boolean"),
  ]),
  entity("AiSecretRef", "ai_secret_ref", "governance", "T", [
    field("name", "string", {index: true}),
    field("provider", "string"),
    field("env", "string", {nullable: true}),
    field("version", "number"),
    field("status", "enum"),
    field("byok", "boolean"),
  ], {constraints: ["uq(tenant_id, name)"]}),
  entity("AiPromptTemplate", "ai_prompt_template", "prompts", "T", [
    field("name", "string", {index: true}),
    field("description", "text", {nullable: true}),
    field("owner", "string", {nullable: true}),
    field("channel", "string", {nullable: true}),
    field("variables", "json"),
    field("messages", "json"),
    field("partials", "json"),
    field("locales", "json"),
    field("output_schema", "json", {nullable: true}),
    field("tools", "json"),
    field("version_policy", "enum"),
  ], {constraints: ["uq(tenant_id, name)"]}),
  entity("AiPromptVersion", "ai_prompt_version", "prompts", "T", [
    field("template_id", "uuid", {reference: "AiPromptTemplate", index: true}),
    field("name", "string", {index: true}),
    field("version", "number"),
    field("hash", "string"),
    field("signature", "string"),
    field("content", "json"),
    field("status", "enum"),
    field("owner", "string", {nullable: true}),
    field("reviewer", "string", {nullable: true}),
    field("reviewed_at", "timestamp", {nullable: true}),
    field("activated_at", "timestamp", {nullable: true}),
    field("deprecated_at", "timestamp", {nullable: true}),
    field("retire_at", "timestamp", {nullable: true}),
    field("changelog", "text", {nullable: true}),
    field("rollout", "json"),
    field("eval_run_id", "uuid", {nullable: true}),
  ], {constraints: ["uq(name, version)"]}),
  entity("AiCompletion", "ai_completion", "foundation", "T", [
    field("request_id", "uuid", {index: true}),
    field("provider", "string"),
    field("model", "string"),
    field("capability", "enum"),
    field("input_ref", "string", {nullable: true}),
    field("output_ref", "string", {nullable: true}),
    field("input_hash", "string", {nullable: true}),
    field("output_hash", "string", {nullable: true}),
    field("parameters", "json"),
    field("latency_ms", "number"),
    field("status", "enum"),
    field("trace", "json", {nullable: true}),
  ], {appendOnly: true, softDelete: false}),
  entity("AiToolDefinition", "ai_tool_definition", "tools", "T", [
    field("name", "string", {index: true}),
    field("description", "text"),
    field("input_schema", "json"),
    field("strict", "boolean"),
    field("side_effect", "enum"),
    field("scopes", "json"),
    field("timeout_ms", "number"),
  ], {constraints: ["uq(tenant_id, name)"]}),
  entity("AiToolCall", "ai_tool_call", "tools", "T", [
    field("request_id", "uuid", {index: true}),
    field("tool", "string"),
    field("arguments", "json", {sensitivity: "personal"}),
    field("valid", "boolean"),
    field("parallel_index", "number"),
    field("status", "enum"),
  ]),
  entity("AiUsageRecord", "ai_usage_record", "usage", "T", [
    field("request_id", "uuid", {index: true}),
    field("principal_id", "uuid", {nullable: true}),
    field("organization_id", "uuid", {nullable: true}),
    field("key_id", "uuid", {nullable: true}),
    field("provider", "string"),
    field("model", "string"),
    field("capability", "enum"),
    field("prompt_version", "string", {nullable: true}),
    field("input_tokens", "number"),
    field("output_tokens", "number"),
    field("cache_read_tokens", "number"),
    field("cache_write_tokens", "number"),
    field("reasoning_tokens", "number"),
    field("units", "number"),
    field("latency_ms", "number"),
    field("status", "enum"),
    field("price_fingerprint", "string"),
    field("currency", "string"),
    field("amount", "number"),
    field("avoided_cost", "number"),
    field("reconciled", "enum", {nullable: true}),
  ], {appendOnly: true, softDelete: false}),
  entity("AiBudgetReservation", "ai_budget_reservation", "usage", "T", [
    field("request_id", "uuid", {index: true}),
    field("quota_id", "uuid", {nullable: true, index: true}),
    field("dimension", "enum"),
    field("amount", "number"),
    field("currency", "string"),
    field("status", "enum"),
    field("expires_at", "timestamp"),
    field("settled_amount", "number", {nullable: true}),
  ]),
  entity("AiQuota", "ai_quota", "usage", "T", [
    field("principal_id", "uuid", {nullable: true}),
    field("key_id", "uuid", {nullable: true}),
    field("dimension", "enum"),
    field("limit", "number"),
    field("window", "enum"),
    field("window_start", "timestamp"),
    field("used", "number"),
    field("hard", "boolean"),
  ]),
  entity("AiGuardrailPolicy", "ai_guardrail_policy", "guardrails", "T", [
    field("name", "string", {index: true}),
    field("version", "number"),
    field("scope", "json"),
    field("rules", "json"),
    field("failure_mode", "enum"),
    field("mode", "enum"),
    field("signed_hash", "string", {nullable: true}),
  ], {constraints: ["uq(tenant_id, name, version)"]}),
  entity("AiGuardrailDecision", "ai_guardrail_decision", "guardrails", "T", [
    field("request_id", "uuid", {index: true}),
    field("policy", "string"),
    field("policy_version", "number"),
    field("stage", "enum"),
    field("allowed", "boolean"),
    field("action", "enum"),
    field("rule", "string"),
    field("score", "number", {nullable: true}),
    field("origin", "enum", {nullable: true}),
    field("findings", "json"),
    field("reason", "text", {nullable: true}),
  ], {appendOnly: true}),
  entity("AiCacheEntry", "ai_cache_entry", "cache", "T", [
    field("key", "string", {index: true}),
    field("principal_scope", "string", {nullable: true}),
    field("model", "string"),
    field("prompt_version", "string", {nullable: true}),
    field("policy_version", "number", {nullable: true}),
    field("fingerprint", "string"),
    field("provenance", "enum"),
    field("input_hash", "string", {nullable: true}),
    field("vector", "json", {nullable: true}),
    field("payload", "json"),
    field("expires_at", "timestamp"),
    field("hits", "number"),
    field("last_hit_at", "timestamp", {nullable: true}),
  ], {constraints: ["uq(tenant_id, key)"]}),
  entity("AiEvalDataset", "ai_eval_dataset", "evals", "T", [
    field("name", "string", {index: true}),
    field("version", "number"),
    field("cases", "json"),
    field("default_scorers", "json"),
    field("threshold", "number"),
    field("pii", "enum"),
    field("signed_hash", "string", {nullable: true}),
  ], {constraints: ["uq(tenant_id, name, version)"]}),
  entity("AiEvalRun", "ai_eval_run", "evals", "T", [
    field("dataset_id", "uuid", {index: true}),
    field("dataset_version", "number"),
    field("status", "enum"),
    field("seed", "number"),
    field("model", "string"),
    field("provider", "string"),
    field("prompt_version", "string", {nullable: true}),
    field("results", "json"),
    field("aggregate", "json"),
    field("baseline_id", "uuid", {nullable: true}),
    field("comparison", "json", {nullable: true}),
    field("exit_code", "number"),
    field("cost", "number"),
    field("started_at", "timestamp"),
    field("finished_at", "timestamp", {nullable: true}),
  ], {appendOnly: true}),
  entity("AiExperiment", "ai_experiment", "experiments", "T", [
    field("name", "string", {index: true}),
    field("kind", "enum"),
    field("status", "enum"),
    field("variants", "json"),
    field("assignment_key", "string"),
    field("stop_on", "json"),
    field("exposures", "number"),
    field("stop_reason", "string", {nullable: true}),
  ], {constraints: ["uq(tenant_id, name)"]}),
  entity("AiFeedback", "ai_feedback", "evals", "T", [
    field("request_id", "uuid", {index: true}),
    field("rating", "number", {nullable: true}),
    field("comment", "text", {nullable: true, sensitivity: "personal"}),
    field("labels", "json"),
  ]),
  entity("AiAuditRecord", "ai_audit_record", "governance", "T", [
    field("type", "string", {index: true}),
    field("actor_id", "uuid", {nullable: true}),
    field("resource", "string", {nullable: true}),
    field("decision", "string"),
    field("correlation_id", "string", {nullable: true}),
    field("before_hash", "string", {nullable: true}),
    field("after_hash", "string", {nullable: true}),
    field("occurred_at", "timestamp"),
    field("metadata", "json", {nullable: true}),
  ], {appendOnly: true, softDelete: false}),
  entity("AiMediaAsset", "ai_media_asset", "multimodal", "T", [
    field("kind", "enum"),
    field("content_type", "string"),
    field("size", "number"),
    field("url", "string", {nullable: true}),
    field("storage_ref", "string", {nullable: true}),
    field("generated", "boolean"),
    field("provenance", "enum"),
    field("retention_days", "number"),
  ]),
  entity("AiBatchJob", "ai_batch_job", "batches", "T", [
    field("name", "string"),
    field("capability", "enum"),
    field("model", "string"),
    field("provider", "string"),
    field("status", "enum"),
    field("manifest", "json"),
    field("idempotency_key", "string", {nullable: true, index: true}),
    field("usage_recorded", "number"),
    field("expires_at", "timestamp"),
  ]),
  entity("AiWebhookSubscription", "ai_webhook_subscription", "foundation", "T", [
    field("url", "string"),
    field("events", "json"),
    field("secret_ref", "string", {nullable: true}),
    field("status", "enum"),
    field("failures", "number"),
  ]),
  entity("AiIdempotencyRecord", "ai_idempotency_record", "foundation", "T", [
    field("key", "string", {index: true}),
    field("scope", "string"),
    field("payload_hash", "string"),
    field("result", "json", {nullable: true}),
    field("status", "enum"),
  ], {constraints: ["uq(tenant_id, key, scope)"]}),
  entity("AiKillSwitch", "ai_kill_switch", "governance", "T", [
    field("scope", "enum"),
    field("target", "string", {nullable: true}),
    field("active", "boolean"),
    field("reason", "text", {nullable: true}),
    field("activated_by", "string", {nullable: true}),
  ]),
]
