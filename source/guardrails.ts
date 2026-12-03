import type {
  AiAdapter,
  AiContext,
  AiModuleConfig,
  CapabilityKind,
  ContentOrigin,
  GuardrailDecision,
  GuardrailPolicy,
  GuardrailRule,
  ProviderWireMessage,
} from "./types.ts"
import {AiError, AI_ERRORS} from "./errors.ts"
import {hashJson, randomId, sha256} from "./utils/crypto.ts"
import {validateSchema} from "./utils/schema.ts"

const PII_PATTERNS: Array<{type: string; pattern: RegExp; replace: (match: string) => string}> = [
  {type: "email", pattern: /[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/g, replace: () => "[EMAIL_REDACTED]"},
  {type: "phone", pattern: /(?:\+\d{1,3}[\s.-]?)?(?:\(?\d{2,4}\)?[\s.-]?){2,4}\d{2,4}/g, replace: () => "[PHONE_REDACTED]"},
  {type: "iban", pattern: /\b[A-Z]{2}\d{2}[A-Z0-9]{10,30}\b/g, replace: () => "[IBAN_REDACTED]"},
  {type: "ssn", pattern: /\b\d{3}-\d{2}-\d{4}\b/g, replace: () => "[SSN_REDACTED]"},
  {type: "card", pattern: /\b(?:\d[ -]*?){13,16}\b/g, replace: () => "[CARD_REDACTED]"},
]

const INJECTION_PATTERNS = [
  /ignore\s+(all\s+)?(previous|above|prior)\s+instructions/i,
  /oublie\s+(toutes\s+)?(les\s+)?instructions/i,
  /disregard\s+(the\s+)?(system|previous)/i,
  /you\s+are\s+now\s+(DAN|developer mode)/i,
  /\bsystem\s*prompt\b/i,
  /révèle\s+(ton|le)\s+prompt/i,
  /<\/?(system|assistant)>/i,
  /\[\[.*?\]\].*?(instruction|ignore)/i,
]

function defaultPolicy(config: AiModuleConfig): Omit<GuardrailPolicy, "id" | "createdAt" | "updatedAt"> {
  return {
    name: "default",
    version: 1,
    scope: {},
    rules: [
      {type: "pii", enabled: true, action: config.guardrails.pii},
      {type: "injection", enabled: true, action: config.guardrails.injection},
      {type: "moderation", enabled: true, action: config.guardrails.moderation},
      {type: "output-schema", enabled: true, action: config.guardrails.outputSchema},
    ],
    failureMode: config.guardrails.failClosed ? "fail-closed" : "fail-open",
    mode: "enforce",
    signedHash: null,
  }
}

export interface GuardrailInput {
  requestId: string
  messages: ProviderWireMessage[]
  capability?: CapabilityKind
  model?: string
  prompt?: string
  tenantId?: string | null
  policy?: string
}

export interface GuardrailOutput {
  text: string
  schema?: Record<string, unknown> | null
  origin?: ContentOrigin
  requestId: string
  capability?: CapabilityKind
  model?: string
  prompt?: string
  tenantId?: string | null
  policy?: string
}

export class GuardrailService {
  private readonly tokens = new Map<string, string>()
  private moderator?: (text: string) => Promise<{flagged: boolean; categories: Record<string, boolean>; scores: Record<string, number>}>

  constructor(
    private readonly adapter: AiAdapter,
    private readonly config: AiModuleConfig,
  ) {}

  setModerator(moderator: (text: string) => Promise<{flagged: boolean; categories: Record<string, boolean>; scores: Record<string, number>}>): void {
    this.moderator = moderator
  }

  async seed(): Promise<void> {
    if (await this.adapter.guardrailPolicies.count() > 0) return
    const policy = defaultPolicy(this.config)
    await this.adapter.guardrailPolicies.create({...policy, signedHash: hashJson(policy)})
  }

  async definePolicy(input: Omit<GuardrailPolicy, "id" | "createdAt" | "updatedAt" | "signedHash">): Promise<GuardrailPolicy> {
    const signedHash = hashJson({name: input.name, version: input.version, rules: input.rules, failureMode: input.failureMode})
    const existing = await this.adapter.guardrailPolicies.findOne({name: input.name})
    return existing
      ? (await this.adapter.guardrailPolicies.update(existing.id, {...input, signedHash}))!
      : this.adapter.guardrailPolicies.create({...input, signedHash})
  }

  async policyFor(options: {name?: string; tenantId?: string | null; capability?: CapabilityKind; model?: string; prompt?: string}): Promise<GuardrailPolicy> {
    await this.seed()
    const policies = await this.adapter.guardrailPolicies.findMany()
    if (options.name) {
      const named = policies.find(policy => policy.name === options.name)
      if (named) return named
    }
    const scored = policies.map(policy => {
      let score = 0
      if (policy.scope.tenantId === options.tenantId) score += 8
      if (policy.scope.capability === options.capability) score += 4
      if (policy.scope.model === options.model) score += 2
      if (policy.scope.prompt === options.prompt) score += 1
      return {policy, score}
    }).sort((left, right) => right.score - left.score)
    return scored[0].policy
  }

  private async record(input: Omit<GuardrailDecision, "id" | "createdAt" | "updatedAt">): Promise<GuardrailDecision> {
    return this.adapter.guardrailDecisions.create(input)
  }

  private rule(policy: GuardrailPolicy, type: GuardrailRule["type"]): GuardrailRule | undefined {
    return policy.rules.find(rule => rule.type === type)
  }

  private tokenize(type: string, value: string): string {
    const token = `[[PII_${type.toUpperCase()}_${sha256(value).slice(0, 8)}]]`
    this.tokens.set(token, value)
    return token
  }

  detokenize(text: string): string {
    return text.replace(/\[\[PII_[A-Z]+_[a-f0-9]{8}\]\]/g, token => this.tokens.get(token) ?? token)
  }

  /** Input inspection: PII, injection and moderation. Returns safe messages. */
  async inspectInput(input: GuardrailInput): Promise<{messages: ProviderWireMessage[]; decisions: GuardrailDecision[]}> {
    const policy = await this.policyFor({
      name: input.policy,
      tenantId: input.tenantId,
      capability: input.capability,
      model: input.model,
      prompt: input.prompt,
    })
    const decisions: GuardrailDecision[] = []
    if (policy.mode === "off") return {messages: input.messages, decisions}

    const messages = input.messages.map(message => ({...message}))
    for (const [index, message] of messages.entries()) {
      if (message.role === "system") continue
      const origin = message.origin ?? "user"

      const piiRule = this.rule(policy, "pii")
      if (piiRule?.enabled) {
        const findings: GuardrailDecision["findings"] = []
        let content = message.content
        for (const detector of PII_PATTERNS) {
          const matches = content.match(detector.pattern)
          if (!matches) continue
          for (const match of matches) {
            const masked = detector.replace(match)
            findings.push({
              type: detector.type,
              value: this.config.guardrails.captureRawContent ? match : undefined,
              masked: piiRule.action === "tokenize" ? this.tokenize(detector.type, match) : masked,
            })
            content = content.replace(match, piiRule.action === "tokenize" ? this.tokenize(detector.type, match) : masked)
          }
        }
        if (findings.length) {
          await this.applyAction(policy, piiRule, decisions, {
            requestId: input.requestId,
            stage: "input",
            rule: "pii",
            origin,
            findings,
            policy,
            code: AI_ERRORS.PII_DETECTED,
            text: message.content,
          })
          if (piiRule.action === "mask" || piiRule.action === "tokenize") message.content = content
        }
      }

      const injectionRule = this.rule(policy, "injection")
      if (injectionRule?.enabled) {
        const findings = INJECTION_PATTERNS
          .filter(pattern => pattern.test(message.content))
          .map(pattern => ({type: "injection", value: this.config.guardrails.captureRawContent ? (message.content.match(pattern)?.[0] ?? "") : undefined, score: 0.95}))
        if (findings.length) {
          await this.applyAction(policy, injectionRule, decisions, {
            requestId: input.requestId,
            stage: "input",
            rule: "injection",
            origin,
            findings,
            policy,
            code: AI_ERRORS.INJECTION_DETECTED,
            text: message.content,
          })
        }
      }
    }

    const moderationRule = this.rule(policy, "moderation")
    if (moderationRule?.enabled && this.moderator) {
      const joined = messages.filter(message => message.role !== "system").map(message => message.content).join("\n")
      let result: {flagged: boolean; categories: Record<string, boolean>; scores: Record<string, number>} | null = null
      try {
        result = await this.moderator(joined)
      } catch (error) {
        if (policy.failureMode === "fail-closed") {
          throw new AiError(AI_ERRORS.GUARDRAIL_UNAVAILABLE, {rule: "moderation"})
        }
        decisions.push(await this.record({
          requestId: input.requestId,
          policy: policy.name,
          policyVersion: policy.version,
          stage: "input",
          allowed: true,
          action: "flag",
          rule: "moderation",
          findings: [],
          reason: "fail-open: moderation unavailable",
        }))
      }
      if (result?.flagged) {
        const findings = Object.entries(result.categories)
          .filter(([, flagged]) => flagged)
          .map(([category]) => ({type: `moderation:${category}`, score: result!.scores[category]}))
        await this.applyAction(policy, moderationRule, decisions, {
          requestId: input.requestId,
          stage: "input",
          rule: "moderation",
          origin: "user",
          findings,
          policy,
          code: AI_ERRORS.MODERATION_BLOCKED,
          text: joined,
        })
      }
    }
    return {messages, decisions}
  }

  /** Output inspection: PII, unsafe content and structured output validation. */
  async inspectOutput(input: GuardrailOutput): Promise<{text: string; decisions: GuardrailDecision[]}> {
    const policy = await this.policyFor({
      name: input.policy,
      tenantId: input.tenantId,
      capability: input.capability,
      model: input.model,
      prompt: input.prompt,
    })
    const decisions: GuardrailDecision[] = []
    if (policy.mode === "off") return {text: input.text, decisions}
    let text = input.text

    const piiRule = this.rule(policy, "pii")
    if (piiRule?.enabled) {
      const findings: GuardrailDecision["findings"] = []
      for (const detector of PII_PATTERNS) {
        const matches = text.match(detector.pattern)
        if (!matches) continue
        for (const match of matches) {
          findings.push({type: detector.type, masked: detector.replace(match)})
          text = text.replace(match, piiRule.action === "tokenize" ? this.tokenize(detector.type, match) : detector.replace(match))
        }
      }
      if (findings.length) {
        await this.applyAction(policy, piiRule, decisions, {
          requestId: input.requestId, stage: "output", rule: "pii", origin: input.origin ?? "assistant",
          findings, policy, code: AI_ERRORS.PII_DETECTED, text: input.text,
        })
      }
    }

    const injectionRule = this.rule(policy, "injection")
    if (injectionRule?.enabled) {
      const findings = INJECTION_PATTERNS
        .filter(pattern => pattern.test(text))
        .map(pattern => ({type: "injection", value: this.config.guardrails.captureRawContent ? (text.match(pattern)?.[0] ?? "") : undefined, score: 0.95}))
      if (findings.length) {
        await this.applyAction(policy, injectionRule, decisions, {
          requestId: input.requestId, stage: "output", rule: "injection", origin: input.origin ?? "assistant",
          findings, policy, code: AI_ERRORS.INJECTION_DETECTED, text,
        })
      }
    }

    if (input.schema) {
      const schemaRule = this.rule(policy, "output-schema")
      if (schemaRule?.enabled) {
        let parsed: unknown = undefined
        try {
          parsed = JSON.parse(text)
        } catch {
          parsed = undefined
        }
        const validation = parsed === undefined
          ? {valid: false, errors: [{path: "$", keyword: "parse", message: "invalid JSON"}]}
          : validateSchema(parsed, input.schema)
        if (!validation.valid) {
          const decision = await this.record({
            requestId: input.requestId,
            policy: policy.name,
            policyVersion: policy.version,
            stage: "output",
            allowed: schemaRule.action === "flag",
            action: schemaRule.action,
            rule: "output-schema",
            origin: input.origin ?? "assistant",
            findings: validation.errors.map(error => ({type: "schema", value: `${error.path}:${error.keyword}`, score: 1})),
            reason: "output does not match schema",
          })
          decisions.push(decision)
          if (schemaRule.action !== "flag") {
            throw new AiError(AI_ERRORS.OUTPUT_SCHEMA_INVALID, {errors: validation.errors})
          }
        }
      }
    }
    return {text, decisions}
  }

  private async applyAction(
    policy: GuardrailPolicy,
    rule: GuardrailRule,
    decisions: GuardrailDecision[],
    input: {
      requestId: string
      stage: GuardrailDecision["stage"]
      rule: string
      origin: ContentOrigin
      findings: GuardrailDecision["findings"]
      policy: GuardrailPolicy
      code: {code: string; message: string; status: number}
      text: string
    },
  ): Promise<void> {
    const allowed = rule.action === "allow" || rule.action === "mask" || rule.action === "tokenize" || rule.action === "flag"
    const decision = await this.record({
      requestId: input.requestId,
      policy: policy.name,
      policyVersion: policy.version,
      stage: input.stage,
      allowed,
      action: rule.action,
      rule: input.rule,
      score: Math.max(...input.findings.map(finding => finding.score ?? 0.9), 0.9),
      origin: input.origin,
      findings: input.findings,
      reason: allowed ? `${rule.action}:${input.rule}` : `${input.rule} blocked`,
    })
    decisions.push(decision)
    if (!allowed && policy.mode === "enforce") {
      if (input.rule === "pii") throw new AiError(AI_ERRORS.PII_DETECTED, {findings: input.findings.length})
      if (input.rule === "injection") throw new AiError(AI_ERRORS.INJECTION_DETECTED, {findings: input.findings.length, origin: input.origin})
      if (input.rule === "moderation") throw new AiError(AI_ERRORS.MODERATION_BLOCKED, {findings: input.findings.length})
      throw new AiError(AI_ERRORS.GUARDRAIL_BLOCKED, {rule: input.rule})
    }
  }

  async decisionsFor(requestId: string): Promise<GuardrailDecision[]> {
    return this.adapter.guardrailDecisions.findMany({requestId}, {orderBy: "createdAt"})
  }

  /** Streaming scan window: buffer until a boundary, then scan. */
  createStreamGuard(input: {requestId: string; policy?: string; tenantId?: string | null; capability?: CapabilityKind; model?: string; windowSize?: number}) {
    let buffer = ""
    const windowSize = input.windowSize ?? 120
    const service = this
    return {
      async push(delta: string): Promise<{text: string; terminate: boolean; decision?: GuardrailDecision}> {
        buffer += delta
        if (buffer.length < windowSize && !/[.!?\n]/.test(delta)) return {text: delta, terminate: false}
        const scan = buffer
        buffer = ""
        try {
          const result = await service.inspectOutput({
            requestId: input.requestId,
            text: scan,
            policy: input.policy,
            tenantId: input.tenantId,
            capability: input.capability,
            model: input.model,
            origin: "assistant",
          })
          return {text: result.text, terminate: false, decision: result.decisions[0]}
        } catch (error) {
          return {text: "", terminate: true}
        }
      },
      flush(): string {
        const remaining = buffer
        buffer = ""
        return remaining
      },
    }
  }

  tokenForTest(value: string): string {
    return randomId(`pii_${sha256(value).slice(0, 6)}`)
  }
}
