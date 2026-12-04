import fs from "node:fs"
import path from "node:path"
import {pathToFileURL} from "node:url"
import {
  CAPABILITIES,
  CAPABILITY_BY_CODE,
  CAPABILITY_DEFINITIONS,
  type AiModuleConfig,
  type AiModuleConfigInput,
  type CapabilityCode,
  type CapabilityId,
  type CapabilityInput,
  type ProviderConfig,
  type ProviderKind,
} from "./types.ts"
import {AI_ERRORS, AiError} from "./errors.ts"

export const CONTRACT_VERSION = "1.0.0"
export const RAITON_SUPPORTED_RANGE = ">=6.20.1-beta.42 <7.0.0"
export const CONFIG_VERSION = 1

export const PRESETS = [
  "fake", "openai", "anthropic", "google", "mistral", "azure", "bedrock", "ollama", "multi",
] as const

export type Preset = (typeof PRESETS)[number]

const DEPENDENCIES: Record<CapabilityId, CapabilityId[]> = Object.fromEntries(
  CAPABILITY_DEFINITIONS.map(definition => [definition.id, [...definition.requires]]),
) as Record<CapabilityId, CapabilityId[]>

const CAPABILITY_ALIASES: Record<string, CapabilityId> = Object.fromEntries(
  CAPABILITY_DEFINITIONS.flatMap(definition => [
    [definition.id, definition.id],
    ...definition.aliases.map(alias => [alias, definition.id]),
  ]),
) as Record<string, CapabilityId>

export const DEFAULT_AI_CONFIG: AiModuleConfig = {
  mode: "single",
  capabilities: CAPABILITIES.filter(capability => capability !== "experiments" && capability !== "compat"),
  defaultProvider: "fake",
  defaultModel: "fake-chat",
  provider: {
    kind: "fake",
    timeoutMs: 30_000,
    maxConcurrency: 16,
    retry: {maxAttempts: 3, baseDelayMs: 100, maxDelayMs: 2_000, jitter: true},
  },
  providers: {},
  routing: {
    policy: "default",
    maxCostPerRequest: undefined,
    fallback: ["fake"],
    hedge: false,
  },
  cache: {
    enabled: true,
    semantic: false,
    ttlSeconds: 300,
    maxEntries: 1_000,
    semanticThreshold: 0.92,
    embeddingModel: "fake-embed",
    allowCreative: false,
  },
  usage: {
    currency: "USD",
    requireIdempotency: false,
    reservationTtlSeconds: 120,
    reconciliationTolerance: 0.01,
  },
  guardrails: {
    pii: "mask",
    injection: "block",
    moderation: "block",
    outputSchema: "block",
    failClosed: true,
    captureRawContent: false,
    rawContentTtlDays: 0,
  },
  prompts: {
    requireReview: false,
    requireSignature: true,
    repairAttempts: 1,
    allowedDialect: "json-schema-draft-2020-12",
  },
  streaming: {
    heartbeatMs: 15_000,
    inactivityTimeoutMs: 60_000,
    maxBufferEvents: 10_000,
    resumeWindowSeconds: 900,
  },
  governance: {
    residency: [],
    allowlist: [],
    blockPrivateNetwork: true,
    retentionDays: 395,
    rawRetentionDays: 0,
    byok: false,
  },
  persistence: {
    dialect: "postgres",
    directory: "source/database",
    tablePrefix: "ai_",
    manifest: "raiton-ai.persistence.json",
  },
  observability: {logLevel: "info", captureContent: false},
  secrets: {
    providerKeyEnv: ["OPENAI_API_KEY", "ANTHROPIC_API_KEY", "GOOGLE_API_KEY", "MISTRAL_API_KEY", "AZURE_OPENAI_API_KEY", "AWS_BEDROCK_API_KEY"],
    signingEnv: "AI_PROMPT_SIGNING_SECRET",
    exportSigningEnv: "AI_EXPORT_SIGNING_SECRET",
  },
}

function mergeDefined<T extends Record<string, any>>(base: T, patch?: Partial<T>): T {
  if (!patch) return {...base}
  const result: any = {...base}
  for (const [key, value] of Object.entries(patch)) {
    if (value === undefined) continue
    if (value && typeof value === "object" && !Array.isArray(value)
      && base[key] && typeof base[key] === "object" && !Array.isArray(base[key])) {
      result[key] = mergeDefined(base[key], value as any)
    } else {
      result[key] = value
    }
  }
  return result
}

export function normalizeCapability(value: CapabilityInput): CapabilityId {
  const raw = String(value).trim().toLowerCase().replace(/[\s_]+/g, "-")
  const canonical = CAPABILITY_ALIASES[raw]
  if (canonical) return canonical
  const padded = /^[0-9]$/.test(raw) ? raw.padStart(3, "0") : raw
  const legacy = CAPABILITY_BY_CODE[padded as CapabilityCode]
  if (legacy) return legacy
  throw new AiError(AI_ERRORS.CONFIG_INVALID, {
    field: "capabilities",
    value,
    available: CAPABILITIES,
    hint: `Utilisez un nom canonique : ${CAPABILITIES.join(", ")}.`,
  })
}

export function resolveCapabilities(input?: CapabilityInput[] | string): CapabilityId[] {
  const values = Array.isArray(input)
    ? input
    : typeof input === "string"
      ? input.split(",")
      : []
  const selected = new Set<CapabilityId>(["foundation"])
  for (const value of values) {
    if (value === undefined || value === null || String(value).trim() === "") continue
    selected.add(normalizeCapability(value))
  }
  for (const capability of selected) {
    for (const dependency of DEPENDENCIES[capability]) {
      if (!selected.has(dependency)) {
        throw new AiError(AI_ERRORS.CAPABILITY_DEPENDENCY_MISSING, {
          capability,
          missing: dependency,
          hint: `Ajoutez la capacité « ${dependency} » à capabilities.`,
        })
      }
    }
  }
  return CAPABILITIES.filter(capability => selected.has(capability))
}

export function hasCapability(config: AiModuleConfig, capability: CapabilityInput): boolean {
  return config.capabilities.includes(normalizeCapability(capability))
}

export const PROJECT_CONFIG_STEMS = [
  "raiton-ai.config.json",
  "raiton-ai.config.mjs",
  "raiton-ai.config.js",
  "raiton-ai.config.ts",
]

export function findProjectConfig(workdir = process.cwd()): string | null {
  for (const stem of PROJECT_CONFIG_STEMS) {
    const file = path.join(workdir, stem)
    if (fs.existsSync(file)) return file
  }
  return null
}

export async function loadProjectConfig(workdir = process.cwd()): Promise<AiModuleConfigInput> {
  const file = findProjectConfig(workdir)
  if (!file) return {}
  try {
    if (file.endsWith(".json")) {
      return JSON.parse(fs.readFileSync(file, "utf-8")) as AiModuleConfigInput
    }
    const module = await import(pathToFileURL(file).href)
    const value = module?.default ?? module
    return value && typeof value === "object" ? value as AiModuleConfigInput : {}
  } catch (error: any) {
    throw new AiError(AI_ERRORS.CONFIG_INVALID, {
      file,
      message: error?.message ?? String(error),
      hint: "Corrigez raiton-ai.config.* avant de démarrer l'application.",
    })
  }
}

export function presetConfig(preset: Preset | string): AiModuleConfigInput {
  switch (preset) {
    case "fake":
      return {
        defaultProvider: "fake",
        defaultModel: "fake-chat",
        provider: {kind: "fake"},
        capabilities: ["providers", "models", "routing", "streaming", "prompts", "tools", "guardrails", "usage", "cache", "evals", "experiments", "multimodal", "batches", "governance", "compat", "prompt-ops", "cost-ops"],
      }
    case "openai":
      return {
        defaultProvider: "openai",
        defaultModel: "gpt-4o-mini",
        provider: {kind: "openai", baseUrl: "https://api.openai.com/v1", apiKeyEnv: "OPENAI_API_KEY", residency: "us"},
        providers: {openai: {kind: "openai", baseUrl: "https://api.openai.com/v1", apiKeyEnv: "OPENAI_API_KEY", residency: "us"}},
        capabilities: ["providers", "models", "routing", "streaming", "prompts", "tools", "guardrails", "usage", "cache", "evals", "governance"],
      }
    case "anthropic":
      return {
        defaultProvider: "anthropic",
        defaultModel: "claude-3-5-sonnet",
        provider: {kind: "anthropic", baseUrl: "https://api.anthropic.com/v1", apiKeyEnv: "ANTHROPIC_API_KEY", residency: "us"},
        providers: {anthropic: {kind: "anthropic", baseUrl: "https://api.anthropic.com/v1", apiKeyEnv: "ANTHROPIC_API_KEY", residency: "us"}},
        capabilities: ["providers", "models", "routing", "streaming", "prompts", "tools", "guardrails", "usage", "cache", "evals", "governance"],
      }
    case "google":
      return {
        defaultProvider: "google",
        defaultModel: "gemini-1.5-flash",
        provider: {kind: "google", baseUrl: "https://generativelanguage.googleapis.com/v1beta", apiKeyEnv: "GOOGLE_API_KEY", residency: "us"},
        providers: {google: {kind: "google", baseUrl: "https://generativelanguage.googleapis.com/v1beta", apiKeyEnv: "GOOGLE_API_KEY", residency: "us"}},
        capabilities: ["providers", "models", "routing", "streaming", "prompts", "tools", "guardrails", "usage", "cache", "evals", "governance"],
      }
    case "mistral":
      return {
        defaultProvider: "mistral",
        defaultModel: "mistral-small-latest",
        provider: {kind: "mistral", baseUrl: "https://api.mistral.ai/v1", apiKeyEnv: "MISTRAL_API_KEY", residency: "eu"},
        providers: {mistral: {kind: "mistral", baseUrl: "https://api.mistral.ai/v1", apiKeyEnv: "MISTRAL_API_KEY", residency: "eu"}},
        capabilities: ["providers", "models", "routing", "streaming", "prompts", "tools", "guardrails", "usage", "cache", "evals", "governance"],
      }
    case "azure":
      return {
        defaultProvider: "azure",
        defaultModel: "gpt-4o-mini",
        provider: {kind: "azure", baseUrl: "https://example.openai.azure.com", apiKeyEnv: "AZURE_OPENAI_API_KEY", residency: "eu"},
        providers: {azure: {kind: "azure", baseUrl: "https://example.openai.azure.com", apiKeyEnv: "AZURE_OPENAI_API_KEY", residency: "eu"}},
        capabilities: ["providers", "models", "routing", "streaming", "prompts", "tools", "guardrails", "usage", "cache", "evals", "governance"],
      }
    case "bedrock":
      return {
        defaultProvider: "bedrock",
        defaultModel: "anthropic.claude-3-5-sonnet",
        provider: {kind: "bedrock", baseUrl: "https://bedrock-runtime.us-east-1.amazonaws.com", apiKeyEnv: "AWS_BEDROCK_API_KEY", region: "us-east-1", residency: "us"},
        providers: {bedrock: {kind: "bedrock", baseUrl: "https://bedrock-runtime.us-east-1.amazonaws.com", apiKeyEnv: "AWS_BEDROCK_API_KEY", region: "us-east-1", residency: "us"}},
        capabilities: ["providers", "models", "routing", "streaming", "prompts", "tools", "guardrails", "usage", "cache", "evals", "governance"],
      }
    case "ollama":
      return {
        defaultProvider: "ollama",
        defaultModel: "llama3.1",
        provider: {kind: "ollama", baseUrl: "http://localhost:11434/v1", residency: "local"},
        providers: {ollama: {kind: "ollama", baseUrl: "http://localhost:11434/v1", residency: "local"}},
        capabilities: ["providers", "models", "routing", "streaming", "prompts", "tools", "guardrails", "usage", "cache", "evals", "governance"],
      }
    case "multi":
      return {
        defaultProvider: "openai",
        defaultModel: "gpt-4o-mini",
        providers: {
          fake: {kind: "fake"},
          openai: {kind: "openai", baseUrl: "https://api.openai.com/v1", apiKeyEnv: "OPENAI_API_KEY", residency: "us"},
          anthropic: {kind: "anthropic", baseUrl: "https://api.anthropic.com/v1", apiKeyEnv: "ANTHROPIC_API_KEY", residency: "us"},
          mistral: {kind: "mistral", baseUrl: "https://api.mistral.ai/v1", apiKeyEnv: "MISTRAL_API_KEY", residency: "eu"},
        },
        routing: {policy: "default", fallback: ["openai", "anthropic", "mistral", "fake"]},
        capabilities: ["providers", "models", "routing", "streaming", "prompts", "tools", "guardrails", "usage", "cache", "evals", "experiments", "governance", "compat", "prompt-ops", "cost-ops"],
      }
    default:
      throw new AiError(AI_ERRORS.CONFIG_INVALID, {field: "preset", value: preset, available: PRESETS})
  }
}

function validateProviderConfig(name: string, config: ProviderConfig): void {
  const kinds: ProviderKind[] = ["fake", "openai", "anthropic", "google", "mistral", "azure", "bedrock", "ollama", "openai-compatible"]
  if (!kinds.includes(config.kind)) {
    throw new AiError(AI_ERRORS.PROVIDER_CONFIG_INVALID, {provider: name, field: "kind", value: config.kind})
  }
  if (config.kind !== "fake" && !config.baseUrl) {
    throw new AiError(AI_ERRORS.PROVIDER_CONFIG_INVALID, {provider: name, field: "baseUrl", hint: "Une baseUrl est requise hors fake."})
  }
  if (config.kind !== "fake" && config.kind !== "ollama" && !config.apiKeyEnv) {
    throw new AiError(AI_ERRORS.PROVIDER_CONFIG_INVALID, {provider: name, field: "apiKeyEnv", hint: "Un secret référencé est requis."})
  }
}

export function resolveAiConfig(input: AiModuleConfigInput = {}): AiModuleConfig {
  const mode = input.mode ?? DEFAULT_AI_CONFIG.mode
  if (!["single", "multi", "hybrid"].includes(mode)) {
    throw new AiError(AI_ERRORS.CONFIG_INVALID, {field: "mode", value: mode})
  }
  const config: AiModuleConfig = mergeDefined(DEFAULT_AI_CONFIG, input as any)
  config.mode = mode
  config.capabilities = resolveCapabilities(input.capabilities ?? DEFAULT_AI_CONFIG.capabilities)
  config.providers = {...(input.providers ?? {})} as Record<string, ProviderConfig>
  if (input.provider) {
    config.provider = mergeDefined(DEFAULT_AI_CONFIG.provider, input.provider)
  }
  const primaryName = config.defaultProvider
  if (!config.providers[primaryName] && primaryName !== "fake") {
    config.providers[primaryName] = mergeDefined(DEFAULT_AI_CONFIG.provider, config.provider)
  }
  if (primaryName === "fake" && !config.providers.fake) {
    config.providers.fake = {kind: "fake", timeoutMs: 30_000, maxConcurrency: 16, retry: {maxAttempts: 3, baseDelayMs: 100, maxDelayMs: 2_000, jitter: true}}
  }
  for (const [name, provider] of Object.entries(config.providers)) {
    const resolved = mergeDefined({kind: "fake"} as ProviderConfig, provider)
    resolved.retry = resolved.retry ?? {maxAttempts: 3, baseDelayMs: 100, maxDelayMs: 2_000, jitter: true}
    config.providers[name] = resolved
    if (name !== "fake") validateProviderConfig(name, resolved)
  }
  if (config.cache.ttlSeconds < 1) {
    throw new AiError(AI_ERRORS.CONFIG_INVALID, {field: "cache.ttlSeconds"})
  }
  if (config.cache.semanticThreshold <= 0 || config.cache.semanticThreshold > 1) {
    throw new AiError(AI_ERRORS.CONFIG_INVALID, {field: "cache.semanticThreshold"})
  }
  if (config.usage.reconciliationTolerance < 0 || config.usage.reconciliationTolerance > 1) {
    throw new AiError(AI_ERRORS.CONFIG_INVALID, {field: "usage.reconciliationTolerance"})
  }
  if (config.governance.rawRetentionDays > 30) {
    throw new AiError(AI_ERRORS.CONFIG_INVALID, {
      field: "governance.rawRetentionDays",
      hint: "La capture brute opt-in ne peut pas dépasser 30 jours sans justification documentée.",
    })
  }
  return config
}

export function requireSecret(envName: string, field: string): string {
  const value = process.env[envName]
  if (!value || !value.trim()) {
    throw new AiError(AI_ERRORS.SECRET_MISSING, {
      field,
      env: envName,
      hint: `Définissez ${envName} dans l'environnement ou fournissez un resolver local.`,
    })
  }
  return value
}

export function validateSecrets(config: AiModuleConfig): void {
  if (config.defaultProvider === "fake") return
  for (const [name, provider] of Object.entries(config.providers)) {
    if (provider.kind === "fake" || provider.kind === "ollama") continue
    if (provider.apiKeyEnv) requireSecret(provider.apiKeyEnv, `providers.${name}.apiKeyEnv`)
  }
}

/** Block private networks, loopback and link-local targets by default. */
export function assertSafeEgressUrl(raw: string, allowPrivate = false): URL {
  let url: URL
  try {
    url = new URL(raw)
  } catch {
    throw new AiError(AI_ERRORS.SSRF_BLOCKED, {reason: "invalid-url"})
  }
  if (!["https:", "http:"].includes(url.protocol)) {
    throw new AiError(AI_ERRORS.SSRF_BLOCKED, {reason: "unsupported-protocol", protocol: url.protocol})
  }
  if (allowPrivate) return url
  const host = url.hostname.toLowerCase().replace(/^\[|\]$/g, "")
  const local = host === "localhost"
    || host === "::1"
    || host.endsWith(".localhost")
    || /^127\./.test(host)
    || /^10\./.test(host)
    || /^192\.168\./.test(host)
    || /^169\.254\./.test(host)
    || /^172\.(1[6-9]|2[0-9]|3[0-1])\./.test(host)
  if (local) throw new AiError(AI_ERRORS.SSRF_BLOCKED, {reason: "private-network", host})
  return url
}

export function validateCapabilityComposition(config: AiModuleConfig): void {
  if (hasCapability(config, "tools") && !hasCapability(config, "prompts")) {
    throw new AiError(AI_ERRORS.CAPABILITY_DEPENDENCY_MISSING, {capability: "tools", missing: "prompts"})
  }
  if (hasCapability(config, "experiments") && !hasCapability(config, "evals")) {
    throw new AiError(AI_ERRORS.CAPABILITY_DEPENDENCY_MISSING, {capability: "experiments", missing: "evals"})
  }
}
