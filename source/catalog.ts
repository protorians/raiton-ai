import type {
  AiAdapter,
  CapabilityKind,
  Model,
  ModelAlias,
  ModelCapabilities,
  ModelPrice,
  PriceBook,
  PriceUnit,
} from "./types.ts"
import {AiError, AI_ERRORS} from "./errors.ts"
import {hashJson} from "./utils/crypto.ts"

const ALL: ModelCapabilities = {
  chat: true, embed: false, rerank: false, image: false, vision: false,
  transcribe: false, speech: false, moderate: false, tools: true, structuredOutputs: true, streaming: true,
}

function caps(patch: Partial<ModelCapabilities> = {}): ModelCapabilities {
  return {...ALL, ...patch}
}

function price(unit: PriceUnit, amount: number, currency = "USD", effectiveFrom = "2026-01-01T00:00:00.000Z"): ModelPrice {
  return {unit, amount, currency, effectiveFrom}
}

interface BuiltinModel {
  name: string
  provider: string
  modelId: string
  displayName: string
  capabilities: ModelCapabilities
  contextWindow: number
  maxOutputTokens: number
  modalities: string[]
  prices: ModelPrice[]
  quality: number
  latencyP95Ms: number
  residency: string[]
  retirementDate?: string | null
  replacement?: string | null
}

export const BUILTIN_MODELS: BuiltinModel[] = [
  {
    name: "fake-chat", provider: "fake", modelId: "fake-chat", displayName: "Fake Chat (déterministe)",
    capabilities: caps({vision: true}), contextWindow: 32_000, maxOutputTokens: 4_096,
    modalities: ["text", "image"], prices: [price("input-token", 0), price("output-token", 0)],
    quality: 0.5, latencyP95Ms: 5, residency: ["local"],
  },
  {
    name: "fake-embed", provider: "fake", modelId: "fake-embed", displayName: "Fake Embeddings (déterministe)",
    capabilities: caps({chat: false, tools: false, structuredOutputs: false, streaming: false, embed: true}),
    contextWindow: 8_192, maxOutputTokens: 0, modalities: ["text"],
    prices: [price("input-token", 0)], quality: 0.5, latencyP95Ms: 2, residency: ["local"],
  },
  {
    name: "fake-rerank", provider: "fake", modelId: "fake-rerank", displayName: "Fake Rerank",
    capabilities: caps({chat: false, tools: false, structuredOutputs: false, streaming: false, rerank: true}),
    contextWindow: 8_192, maxOutputTokens: 0, modalities: ["text"],
    prices: [price("input-token", 0)], quality: 0.5, latencyP95Ms: 2, residency: ["local"],
  },
  {
    name: "fake-image", provider: "fake", modelId: "fake-image", displayName: "Fake Image",
    capabilities: caps({chat: false, tools: false, structuredOutputs: false, streaming: false, image: true}),
    contextWindow: 0, maxOutputTokens: 0, modalities: ["image"],
    prices: [price("image", 0)], quality: 0.5, latencyP95Ms: 5, residency: ["local"],
  },
  {
    name: "fake-transcribe", provider: "fake", modelId: "fake-transcribe", displayName: "Fake Transcription",
    capabilities: caps({chat: false, tools: false, structuredOutputs: false, streaming: false, transcribe: true}),
    contextWindow: 0, maxOutputTokens: 0, modalities: ["audio", "text"],
    prices: [price("second", 0)], quality: 0.5, latencyP95Ms: 5, residency: ["local"],
  },
  {
    name: "fake-speech", provider: "fake", modelId: "fake-speech", displayName: "Fake Speech",
    capabilities: caps({chat: false, tools: false, structuredOutputs: false, streaming: false, speech: true}),
    contextWindow: 0, maxOutputTokens: 0, modalities: ["text", "audio"],
    prices: [price("character", 0)], quality: 0.5, latencyP95Ms: 5, residency: ["local"],
  },
  {
    name: "fake-moderate", provider: "fake", modelId: "fake-moderate", displayName: "Fake Moderation",
    capabilities: caps({chat: false, tools: false, structuredOutputs: false, streaming: false, moderate: true}),
    contextWindow: 8_192, maxOutputTokens: 0, modalities: ["text"],
    prices: [price("input-token", 0)], quality: 0.5, latencyP95Ms: 2, residency: ["local"],
  },
  {
    name: "gpt-4o-mini", provider: "openai", modelId: "gpt-4o-mini", displayName: "OpenAI GPT-4o mini",
    capabilities: caps({vision: true}), contextWindow: 128_000, maxOutputTokens: 16_384,
    modalities: ["text", "image"],
    prices: [price("input-token", 0.00000015, "USD", "2024-07-18T00:00:00.000Z"), price("output-token", 0.0000006, "USD", "2024-07-18T00:00:00.000Z")],
    quality: 0.72, latencyP95Ms: 900, residency: ["us", "eu"],
  },
  {
    name: "gpt-4o", provider: "openai", modelId: "gpt-4o", displayName: "OpenAI GPT-4o",
    capabilities: caps({vision: true}), contextWindow: 128_000, maxOutputTokens: 16_384,
    modalities: ["text", "image"],
    prices: [price("input-token", 0.0000025, "USD", "2024-05-13T00:00:00.000Z"), price("output-token", 0.00001, "USD", "2024-05-13T00:00:00.000Z")],
    quality: 0.9, latencyP95Ms: 1_400, residency: ["us", "eu"],
  },
  {
    name: "text-embedding-3-small", provider: "openai", modelId: "text-embedding-3-small", displayName: "OpenAI Embedding 3 small",
    capabilities: caps({chat: false, tools: false, structuredOutputs: false, streaming: false, embed: true}),
    contextWindow: 8_191, maxOutputTokens: 0, modalities: ["text"],
    prices: [price("input-token", 0.00000002, "USD", "2024-01-25T00:00:00.000Z")],
    quality: 0.8, latencyP95Ms: 300, residency: ["us", "eu"],
  },
  {
    name: "claude-3-5-sonnet", provider: "anthropic", modelId: "claude-3-5-sonnet-20241022", displayName: "Anthropic Claude 3.5 Sonnet",
    capabilities: caps({vision: true}), contextWindow: 200_000, maxOutputTokens: 8_192,
    modalities: ["text", "image"],
    prices: [price("input-token", 0.000003, "USD", "2024-10-22T00:00:00.000Z"), price("output-token", 0.000015, "USD", "2024-10-22T00:00:00.000Z")],
    quality: 0.91, latencyP95Ms: 1_200, residency: ["us", "eu"],
  },
  {
    name: "claude-3-haiku", provider: "anthropic", modelId: "claude-3-haiku-20240307", displayName: "Anthropic Claude 3 Haiku",
    capabilities: caps({vision: true}), contextWindow: 200_000, maxOutputTokens: 4_096,
    modalities: ["text", "image"],
    prices: [price("input-token", 0.00000025, "USD"), price("output-token", 0.00000125, "USD")],
    quality: 0.68, latencyP95Ms: 600, residency: ["us", "eu"],
  },
  {
    name: "gemini-1.5-flash", provider: "google", modelId: "gemini-1.5-flash", displayName: "Google Gemini 1.5 Flash",
    capabilities: caps({vision: true}), contextWindow: 1_000_000, maxOutputTokens: 8_192,
    modalities: ["text", "image", "audio"],
    prices: [price("input-token", 0.000000075, "USD"), price("output-token", 0.0000003, "USD")],
    quality: 0.75, latencyP95Ms: 700, residency: ["us", "eu"],
  },
  {
    name: "gemini-1.5-pro", provider: "google", modelId: "gemini-1.5-pro", displayName: "Google Gemini 1.5 Pro",
    capabilities: caps({vision: true}), contextWindow: 2_000_000, maxOutputTokens: 8_192,
    modalities: ["text", "image", "audio"],
    prices: [price("input-token", 0.00000125, "USD"), price("output-token", 0.000005, "USD")],
    quality: 0.88, latencyP95Ms: 1_300, residency: ["us", "eu"],
  },
  {
    name: "text-embedding-004", provider: "google", modelId: "text-embedding-004", displayName: "Google Embedding 004",
    capabilities: caps({chat: false, tools: false, structuredOutputs: false, streaming: false, embed: true}),
    contextWindow: 2_048, maxOutputTokens: 0, modalities: ["text"],
    prices: [price("input-token", 0)], quality: 0.78, latencyP95Ms: 250, residency: ["us", "eu"],
  },
  {
    name: "mistral-small-latest", provider: "mistral", modelId: "mistral-small-latest", displayName: "Mistral Small",
    capabilities: caps(), contextWindow: 32_000, maxOutputTokens: 8_192, modalities: ["text"],
    prices: [price("input-token", 0.0000002, "EUR"), price("output-token", 0.0000006, "EUR")],
    quality: 0.66, latencyP95Ms: 650, residency: ["eu"],
  },
  {
    name: "mistral-large-latest", provider: "mistral", modelId: "mistral-large-latest", displayName: "Mistral Large",
    capabilities: caps(), contextWindow: 128_000, maxOutputTokens: 8_192, modalities: ["text"],
    prices: [price("input-token", 0.000002, "EUR"), price("output-token", 0.000006, "EUR")],
    quality: 0.82, latencyP95Ms: 1_100, residency: ["eu"],
  },
  {
    name: "mistral-embed", provider: "mistral", modelId: "mistral-embed", displayName: "Mistral Embed",
    capabilities: caps({chat: false, tools: false, structuredOutputs: false, streaming: false, embed: true}),
    contextWindow: 8_192, maxOutputTokens: 0, modalities: ["text"],
    prices: [price("input-token", 0.0000001, "EUR")], quality: 0.76, latencyP95Ms: 280, residency: ["eu"],
  },
  {
    name: "llama3.1", provider: "ollama", modelId: "llama3.1", displayName: "Ollama Llama 3.1 (local)",
    capabilities: caps({tools: true}), contextWindow: 128_000, maxOutputTokens: 8_192, modalities: ["text"],
    prices: [price("input-token", 0), price("output-token", 0)], quality: 0.62, latencyP95Ms: 400, residency: ["local"],
  },
  {
    name: "anthropic.claude-3-5-sonnet", provider: "bedrock", modelId: "anthropic.claude-3-5-sonnet-20241022-v2:0", displayName: "Bedrock Claude 3.5 Sonnet",
    capabilities: caps({vision: true}), contextWindow: 200_000, maxOutputTokens: 8_192, modalities: ["text", "image"],
    prices: [price("input-token", 0.000003), price("output-token", 0.000015)], quality: 0.9, latencyP95Ms: 1_300, residency: ["us", "eu"],
  },
]

export const BUILTIN_ALIASES: Array<{alias: string; target: string; description: string}> = [
  {alias: "fast", target: "gpt-4o-mini", description: "Modèle rapide et économique."},
  {alias: "cheap", target: "gpt-4o-mini", description: "Modèle au coût le plus bas."},
  {alias: "smart", target: "gpt-4o", description: "Modèle de plus haute qualité."},
  {alias: "local", target: "llama3.1", description: "Modèle local sans egress."},
  {alias: "eu", target: "mistral-large-latest", description: "Modèle résident en Union européenne."},
  {alias: "embed", target: "text-embedding-3-small", description: "Embeddings par défaut."},
]

export class ModelCatalog {
  constructor(
    private readonly adapter: AiAdapter,
    private readonly defaultProvider: string,
  ) {}

  async seed(): Promise<void> {
    if (await this.adapter.models.count() > 0) return
    for (const model of BUILTIN_MODELS) {
      await this.adapter.models.create({
        name: model.name,
        provider: model.provider,
        modelId: model.modelId,
        displayName: model.displayName,
        capabilities: model.capabilities,
        contextWindow: model.contextWindow,
        maxOutputTokens: model.maxOutputTokens,
        modalities: model.modalities,
        prices: model.prices,
        quality: model.quality,
        latencyP95Ms: model.latencyP95Ms,
        residency: model.residency,
        retirementDate: model.retirementDate ?? null,
        replacement: model.replacement ?? null,
        signedHash: hashJson({name: model.name, provider: model.provider, prices: model.prices}),
        source: "builtin",
      })
    }
    await this.seedAliases()
    await this.seedPriceBook()
  }

  private async seedAliases(): Promise<void> {
    if (await this.adapter.aliases.count() > 0) return
    for (const alias of BUILTIN_ALIASES) {
      await this.adapter.aliases.create({alias: alias.alias, target: alias.target, description: alias.description})
    }
  }

  private async seedPriceBook(): Promise<void> {
    if (await this.adapter.priceBooks.count() > 0) return
    const prices = BUILTIN_MODELS.flatMap(model => model.prices.map(price => ({model: model.modelId, price})))
    await this.adapter.priceBooks.create({
      name: "builtin",
      version: 1,
      currency: "USD",
      effectiveFrom: "2026-01-01T00:00:00.000Z",
      source: "builtin",
      fingerprint: hashJson(prices),
      prices,
    })
  }

  async list(filter: {provider?: string; capability?: CapabilityKind} = {}): Promise<Model[]> {
    const models = await this.adapter.models.findMany({}, {orderBy: "provider"})
    return models.filter(model => {
      if (filter.provider && model.provider !== filter.provider) return false
      if (filter.capability && !(model.capabilities as any)[filter.capability]) return false
      return !model.deletedAt
    })
  }

  async resolve(nameOrAlias: string): Promise<Model> {
    const alias = await this.adapter.aliases.findOne({alias: nameOrAlias})
    const name = alias?.target ?? nameOrAlias
    const models = await this.adapter.models.findMany()
    const model = models.find(candidate =>
      candidate.modelId === name
      || candidate.displayName === name
      || (candidate as any).name === name
      || `${candidate.provider}:${candidate.modelId}` === name,
    )
    if (!model) throw new AiError(AI_ERRORS.MODEL_NOT_FOUND, {model: nameOrAlias})
    if (model.retirementDate && Date.parse(model.retirementDate) <= Date.now()) {
      throw new AiError(AI_ERRORS.MODEL_RETIRED, {model: model.modelId, replacement: model.replacement})
    }
    return model
  }

  /** Resolve by provider-scoped id, falling back to the default provider. */
  async resolveForProvider(provider: string, name: string): Promise<Model | null> {
    const models = await this.adapter.models.findMany({provider})
    return models.find(model => model.modelId === name || model.displayName === name || (model as any).name === name) ?? null
  }

  modelName(model: Model): string {
    return (model as any).name ?? model.modelId
  }

  priceFor(model: Model, unit: PriceUnit, at = new Date()): ModelPrice {
    const effective = model.prices
      .filter(price => price.unit === unit && Date.parse(price.effectiveFrom) <= at.getTime())
      .sort((left, right) => Date.parse(right.effectiveFrom) - Date.parse(left.effectiveFrom))
    const found = effective[0]
    if (!found) throw new AiError(AI_ERRORS.PRICE_NOT_FOUND, {model: model.modelId, unit})
    return found
  }

  /** Cost of a call from provider usage. Provider usage is authoritative. */
  costOf(model: Model, usage: {inputTokens: number; outputTokens: number; units?: number; cacheReadTokens?: number}): {amount: number; currency: string; priceFingerprint: string} {
    let amount = 0
    const pick = (unit: PriceUnit): ModelPrice | undefined => model.prices
      .filter(price => price.unit === unit && Date.parse(price.effectiveFrom) <= Date.now())
      .sort((left, right) => Date.parse(right.effectiveFrom) - Date.parse(left.effectiveFrom))[0]
    const input = pick("input-token")
    const output = pick("output-token")
    const cacheRead = pick("input-token")
    amount += usage.inputTokens * (input?.amount ?? 0)
    amount += usage.outputTokens * (output?.amount ?? 0)
    if (usage.cacheReadTokens && cacheRead?.cacheReadAmount !== undefined) {
      amount -= usage.cacheReadTokens * (cacheRead.amount ?? 0)
      amount += usage.cacheReadTokens * cacheRead.cacheReadAmount
    }
    if (!input && !output && usage.units && model.prices[0]) {
      amount = usage.units * model.prices[0].amount
    }
    const currency = model.prices[0]?.currency ?? "USD"
    return {amount, currency, priceFingerprint: model.signedHash ?? hashJson(model.prices)}
  }

  async explain(name: string): Promise<{model: Model; alias: ModelAlias | null; prices: ModelPrice[]}> {
    const alias = await this.adapter.aliases.findOne({alias: name})
    const model = await this.resolve(name)
    return {model, alias, prices: model.prices}
  }

  async upsert(model: Omit<Model, "id" | "createdAt" | "updatedAt">): Promise<Model> {
    const existing = await this.adapter.models.findOne({provider: model.provider, modelId: model.modelId})
    if (existing) return (await this.adapter.models.update(existing.id, model))!
    return this.adapter.models.create(model)
  }

  async priceBook(): Promise<PriceBook | null> {
    const books = await this.adapter.priceBooks.findMany({}, {orderBy: "version", order: "desc"})
    return books[0] ?? null
  }

  defaultModel(): string {
    return this.defaultProvider
  }
}
