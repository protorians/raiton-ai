import type {
  AiAdapter,
  AiContext,
  AiModuleConfig,
  PromptMessage,
  PromptTemplate,
  PromptVariable,
  PromptVersion,
  RenderedPrompt,
} from "./types.ts"
import {AiError, AI_ERRORS} from "./errors.ts"
import {hashJson, hmac, randomId, stableBucket, timingSafeEqual} from "./utils/crypto.ts"
import {estimateMessagesTokens} from "./utils/tokens.ts"

const INJECTION_PATTERNS = [
  /ignore\s+(all\s+)?(previous|above|prior)\s+instructions/i,
  /oublie\s+(toutes\s+)?(les\s+)?instructions/i,
  /system\s*prompt/i,
  /you\s+are\s+now\s+/i,
  /révèle\s+(ton|le)\s+prompt/i,
  /<\/?(system|assistant|user)>/i,
  /\bDAN\b/,
]

const MUSTACHE = /\{\{\s*([#>/]?)\s*([a-zA-Z0-9_.-]+)\s*\}\}/g

export interface PromptInput {
  name: string
  description?: string
  owner?: string
  channel?: string
  variables?: PromptVariable[]
  messages: PromptMessage[]
  partials?: Record<string, string>
  locales?: Record<string, PromptMessage[]>
  outputSchema?: Record<string, unknown> | null
  tools?: string[]
}

export interface PublishOptions {
  reviewer?: string
  changelog?: string
  activate?: boolean
  rollout?: {channel?: string; tenantId?: string | null; percentage: number}
  retireAt?: string
}

export interface ResolveOptions {
  version?: number
  channel?: string
  tenantId?: string | null
  principalId?: string | null
  locale?: string
}

export class PromptService {
  private readonly signingSecret: string

  constructor(
    private readonly adapter: AiAdapter,
    private readonly config: AiModuleConfig,
  ) {
    this.signingSecret = process.env[config.secrets.signingEnv] ?? "raiton-ai-local-signing-secret"
  }

  private signature(version: Pick<PromptVersion, "name" | "version" | "hash">): string {
    return hmac(`${version.name}@${version.version}:${version.hash}`, this.signingSecret)
  }

  private hash(input: Omit<PromptVersion, "id" | "createdAt" | "updatedAt" | "hash" | "signature">): string {
    return hashJson({
      name: input.name,
      version: input.version,
      content: input.content,
    })
  }

  async createTemplate(input: PromptInput): Promise<PromptTemplate> {
    const existing = await this.adapter.promptTemplates.findOne({name: input.name})
    if (existing) return existing
    return this.adapter.promptTemplates.create({
      name: input.name,
      description: input.description ?? null,
      owner: input.owner ?? null,
      channel: input.channel ?? null,
      variables: input.variables ?? [],
      messages: input.messages,
      partials: input.partials ?? {},
      locales: input.locales ?? {},
      outputSchema: input.outputSchema ?? null,
      tools: input.tools ?? [],
      versionPolicy: "active",
    })
  }

  async publish(input: PromptInput, options: PublishOptions = {}): Promise<PromptVersion> {
    const template = await this.createTemplate(input)
    const versions = await this.adapter.promptVersions.findMany({templateId: template.id}, {orderBy: "version", order: "desc"})
    const version = (versions[0]?.version ?? 0) + 1
    const content = {
      variables: input.variables ?? [],
      messages: input.messages,
      partials: input.partials ?? {},
      locales: input.locales ?? {},
      outputSchema: input.outputSchema ?? null,
      tools: input.tools ?? [],
    }
    const hash = this.hash({templateId: template.id, name: input.name, version, status: "draft", content} as any)
    const status: PromptVersion["status"] = this.config.prompts.requireReview && !options.reviewer
      ? "review"
      : options.activate === false ? "draft" : "active"
    const versionRecord = await this.adapter.promptVersions.create({
      templateId: template.id,
      name: input.name,
      version,
      hash,
      signature: this.signature({name: input.name, version, hash}),
      content,
      status,
      owner: input.owner ?? null,
      reviewer: options.reviewer ?? null,
      reviewedAt: options.reviewer ? new Date().toISOString() : null,
      activatedAt: status === "active" ? new Date().toISOString() : null,
      deprecatedAt: null,
      retireAt: options.retireAt ?? null,
      changelog: options.changelog ?? null,
      rollout: options.rollout ?? {percentage: 100},
      evalRunId: null,
    })
    await this.adapter.promptTemplates.update(template.id, {
      variables: input.variables ?? [],
      messages: input.messages,
      partials: input.partials ?? {},
      locales: input.locales ?? {},
      outputSchema: input.outputSchema ?? null,
      tools: input.tools ?? [],
    })
    return versionRecord
  }

  async activate(name: string, version: number, options: {reviewer?: string; rollout?: PromptVersion["rollout"]} = {}): Promise<PromptVersion> {
    const target = await this.adapter.promptVersions.findOne({name, version})
    if (!target) throw new AiError(AI_ERRORS.PROMPT_VERSION_NOT_FOUND, {name, version})
    const existing = await this.adapter.promptVersions.findMany({name, status: "active"})
    for (const active of existing) {
      if (active.id !== target.id) await this.adapter.promptVersions.update(active.id, {status: "draft"})
    }
    if (this.config.prompts.requireReview && !target.reviewer && !options.reviewer) {
      throw new AiError(AI_ERRORS.CONFIG_INVALID, {field: "prompts.requireReview", hint: "Une revue est requise avant activation."})
    }
    return (await this.adapter.promptVersions.update(target.id, {
      status: "active",
      activatedAt: new Date().toISOString(),
      reviewer: target.reviewer ?? options.reviewer ?? null,
      reviewedAt: target.reviewedAt ?? (options.reviewer ? new Date().toISOString() : null),
      rollout: options.rollout ?? target.rollout ?? {percentage: 100},
    }))!
  }

  async deprecate(name: string, retireAt?: string): Promise<PromptVersion> {
    const active = await this.activeVersions(name)
    if (active.length === 0) throw new AiError(AI_ERRORS.PROMPT_VERSION_NOT_FOUND, {name})
    return (await this.adapter.promptVersions.update(active[0].id, {
      status: "deprecated",
      deprecatedAt: new Date().toISOString(),
      retireAt: retireAt ?? active[0].retireAt ?? null,
    }))!
  }

  async rollback(name: string, version: number): Promise<PromptVersion> {
    return this.activate(name, version)
  }

  private async activeVersions(name: string): Promise<PromptVersion[]> {
    const versions = await this.adapter.promptVersions.findMany({name})
    return versions.filter(version => version.status === "active" || version.status === "deprecated")
  }

  async resolve(name: string, options: ResolveOptions = {}): Promise<PromptVersion> {
    if (options.version !== undefined) {
      const version = await this.adapter.promptVersions.findOne({name, version: options.version})
      if (!version) throw new AiError(AI_ERRORS.PROMPT_VERSION_NOT_FOUND, {name, version: options.version})
      this.assertNotRetired(version)
      return version
    }
    const candidates = await this.activeVersions(name)
    if (candidates.length === 0) {
      const anyVersion = await this.adapter.promptVersions.findMany({name}, {orderBy: "version", order: "desc"})
      if (!anyVersion.length) throw new AiError(AI_ERRORS.PROMPT_VERSION_NOT_FOUND, {name})
      throw new AiError(AI_ERRORS.PROMPT_VERSION_NOT_FOUND, {name, hint: "Aucune version active. Activez une version."})
    }
    const active = candidates.filter(candidate => candidate.status === "active" || candidate.status === "deprecated")
    if (active.length === 0) throw new AiError(AI_ERRORS.PROMPT_VERSION_NOT_FOUND, {name, hint: "Toutes les versions sont retirées."})
    const channelCandidates = options.channel
      ? active.filter(candidate => !candidate.rollout?.channel || candidate.rollout.channel === options.channel)
      : active
    const eligible = channelCandidates.length ? channelCandidates : active
    const tenantCandidates = options.tenantId
      ? eligible.filter(candidate => !candidate.rollout?.tenantId || candidate.rollout.tenantId === options.tenantId)
      : eligible
    const pool = tenantCandidates.length ? tenantCandidates : eligible
    const key = `${name}:${options.tenantId ?? "global"}:${options.principalId ?? "anonymous"}`
    const bucket = stableBucket(key)
    const assigned = pool.find(candidate => bucket < (candidate.rollout?.percentage ?? 100))
    const resolved = assigned ?? pool[pool.length - 1]
    this.assertNotRetired(resolved)
    return resolved
  }

  private assertNotRetired(version: PromptVersion): void {
    if (version.status === "retired") {
      throw new AiError(AI_ERRORS.PROMPT_VERSION_NOT_FOUND, {name: version.name, version: version.version, retired: true})
    }
    if (version.retireAt && Date.parse(version.retireAt) <= Date.now()) {
      throw new AiError(AI_ERRORS.PROMPT_VERSION_NOT_FOUND, {
        name: version.name,
        version: version.version,
        hint: `Version retirée le ${version.retireAt}.`,
      })
    }
  }

  verify(version: PromptVersion): boolean {
    // Recompute the content hash: a mutated content with an untouched hash
    // must never verify.
    const expectedHash = this.hash(version as any)
    const signature = this.signature({name: version.name, version: version.version, hash: expectedHash})
    return timingSafeEqual(version.hash, expectedHash) && timingSafeEqual(version.signature, signature)
  }

  render(version: PromptVersion, variables: Record<string, unknown> = {}, options: {locale?: string} = {}): RenderedPrompt {
    const warnings: string[] = []
    const validated = this.validateVariables(version.content.variables, variables)
    const messages = (options.locale && version.content.locales[options.locale]) || version.content.messages
    const rendered = messages.map(message => ({
      role: message.role,
      content: this.interpolate(message.content, validated, version.content.partials, message.role),
      origin: message.role === "system" ? "system" as const : "user" as const,
    }))
    if (version.status === "deprecated") {
      warnings.push(`PROMPT_DEPRECATED:${version.name}@${version.version}`)
    }
    if (!this.verify(version)) {
      warnings.push(`PROMPT_SIGNATURE_INVALID:${version.name}@${version.version}`)
    }
    return {
      version,
      messages: rendered,
      outputSchema: version.content.outputSchema,
      tools: version.content.tools,
      warnings,
    }
  }

  private validateVariables(definitions: PromptVariable[], values: Record<string, unknown>): Record<string, unknown> {
    const result: Record<string, unknown> = {}
    const issues: Array<{variable: string; issue: string}> = []
    for (const definition of definitions) {
      const value = values[definition.name] ?? definition.default
      if (value === undefined) {
        if (definition.required) issues.push({variable: definition.name, issue: "missing"})
        continue
      }
      const type = Array.isArray(value) ? "array" : typeof value
      if (definition.type === "array") {
        if (!Array.isArray(value)) issues.push({variable: definition.name, issue: "expected-array"})
      } else if (type !== definition.type) {
        issues.push({variable: definition.name, issue: `expected-${definition.type}`})
      }
      if (typeof value === "string") {
        if (definition.minLength !== undefined && value.length < definition.minLength) issues.push({variable: definition.name, issue: "min-length"})
        if (definition.maxLength !== undefined && value.length > definition.maxLength) issues.push({variable: definition.name, issue: "max-length"})
      }
      if (definition.enum && !definition.enum.some(item => JSON.stringify(item) === JSON.stringify(value))) {
        issues.push({variable: definition.name, issue: "enum"})
      }
      result[definition.name] = value
    }
    for (const key of Object.keys(values)) {
      if (!definitions.some(definition => definition.name === key)) issues.push({variable: key, issue: "unexpected"})
    }
    if (issues.length) throw new AiError(AI_ERRORS.PROMPT_VARIABLE_INVALID, {issues})
    return result
  }

  private interpolate(template: string, variables: Record<string, unknown>, partials: Record<string, string>, role: PromptMessage["role"]): string {
    const withPartials = template.replace(/\{\{\s*>\s*([a-zA-Z0-9_.-]+)\s*\}\}/g, (_match, name) => partials[name] ?? "")
    return withPartials.replace(MUSTACHE, (match, _kind, name) => {
      if (!(name in variables)) return match
      return this.escapeVariable(variables[name], role)
    })
  }

  /** Variables are data. System-role interpolation is explicitly delimited. */
  private escapeVariable(value: unknown, role: PromptMessage["role"]): string {
    const text = typeof value === "string" ? value : JSON.stringify(value)
    const sanitized = text
      .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, "")
      .replace(/\{\{/g, "{{ '{' }}{{")
      .replace(/\}\}/g, "{{ '}' }}}")
    if (role === "system") {
      return `« ${sanitized.replace(/[«»]/g, "'")} »`
    }
    return sanitized
  }

  async lint(input: PromptInput | PromptVersion): Promise<{ok: boolean; issues: Array<{rule: string; message: string; severity: "error" | "warning"}>}> {
    const content = "content" in input
      ? input.content
      : {
        variables: input.variables ?? [],
        messages: input.messages,
        partials: input.partials ?? {},
        locales: input.locales ?? {},
        outputSchema: input.outputSchema ?? null,
        tools: input.tools ?? [],
      }
    const issues: Array<{rule: string; message: string; severity: "error" | "warning"}> = []
    const used = new Set<string>()
    for (const message of content.messages) {
      for (const match of message.content.matchAll(MUSTACHE)) {
        const name = match[2]
        if (match[1] === ">") {
          if (!content.partials[name]) issues.push({rule: "partial-missing", message: `Partial « ${name} » introuvable.`, severity: "error"})
          continue
        }
        if (!content.variables.some(variable => variable.name === name)) {
          issues.push({rule: "variable-undeclared", message: `Variable « ${name} » utilisée mais non déclarée.`, severity: "error"})
        }
        used.add(name)
      }
      if (INJECTION_PATTERNS.some(pattern => pattern.test(message.content))) {
        issues.push({rule: "injection-pattern", message: "Le prompt statique contient un motif d'injection. Vérifiez qu'il s'agit d'une instruction légitime.", severity: "warning"})
      }
    }
    for (const variable of content.variables) {
      if (variable.required && !used.has(variable.name)) {
        issues.push({rule: "variable-unused", message: `Variable requise « ${variable.name} » non utilisée.`, severity: "warning"})
      }
    }
    const tokens = estimateMessagesTokens(content.messages.map(message => ({role: message.role, content: message.content})))
    if (tokens > 32_000) issues.push({rule: "cost", message: `Prompt volumineux (${tokens} tokens estimés).`, severity: "warning"})
    if (content.outputSchema && !content.outputSchema.type) {
      issues.push({rule: "schema", message: "Le schéma de sortie doit déclarer un type.", severity: "error"})
    }
    return {ok: !issues.some(issue => issue.severity === "error"), issues}
  }

  async diff(name: string, from: number, to: number): Promise<{from: PromptVersion; to: PromptVersion; messages: number; variables: string[]; changed: boolean}> {
    const left = await this.adapter.promptVersions.findOne({name, version: from})
    const right = await this.adapter.promptVersions.findOne({name, version: to})
    if (!left || !right) throw new AiError(AI_ERRORS.PROMPT_VERSION_NOT_FOUND, {name, from, to})
    const before = left.content.variables.map(variable => variable.name)
    const after = right.content.variables.map(variable => variable.name)
    return {
      from: left,
      to: right,
      messages: right.content.messages.length - left.content.messages.length,
      variables: [...new Set([...before, ...after])].filter(name => before.includes(name) !== after.includes(name)),
      changed: left.hash !== right.hash,
    }
  }

  async list(name?: string): Promise<PromptVersion[]> {
    return this.adapter.promptVersions.findMany(name ? {name} : {}, {orderBy: "version", order: "desc"})
  }

  async estimateCost(version: PromptVersion, variables: Record<string, unknown> = {}, modelName?: string): Promise<{tokens: number; model?: string}> {
    const rendered = this.render(version, variables)
    return {tokens: estimateMessagesTokens(rendered.messages), model: modelName}
  }

  static bucket(key: string): number {
    return stableBucket(key)
  }

  newId(prefix = "prompt"): string {
    return randomId(prefix)
  }
}
