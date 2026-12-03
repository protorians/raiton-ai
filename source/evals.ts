import type {
  AiAdapter,
  AiContext,
  ChatInput,
  ChatResult,
  EvalCase,
  EvalDataset,
  EvalResult,
  EvalRun,
  Feedback,
} from "./types.ts"
import {AiError, AI_ERRORS} from "./errors.ts"
import {hashJson} from "./utils/crypto.ts"
import {bootstrapConfidenceInterval, mean, proportionalSignificance} from "./utils/stats.ts"
import {extractJson, validateSchema} from "./utils/schema.ts"

export interface EvalRunner {
  chat(input: ChatInput, ctx?: AiContext): Promise<ChatResult>
}

export interface DatasetInput {
  name: string
  version?: number
  cases: EvalCase[]
  defaultScorers?: string[]
  threshold?: number
  pii?: EvalDataset["pii"]
}

export interface RunOptions {
  model?: string
  provider?: string
  promptName?: string
  promptVersion?: number
  seed?: number
  budget?: number
  parallelism?: number
  baselineId?: string
  judgeAgreement?: number
  tenantId?: string
}

export interface JudgeCalibration {
  judge: string
  agreement: number
  calibrated: boolean
  samples: number
  threshold: number
}

function percentile(values: number[], p: number): number {
  if (values.length === 0) return 0
  const sorted = [...values].sort((a, b) => a - b)
  const index = Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1))
  return sorted[index]
}

export class EvalService {
  private readonly calibrations = new Map<string, JudgeCalibration>()

  constructor(
    private readonly adapter: AiAdapter,
    private readonly runner: EvalRunner,
  ) {}

  async createDataset(input: DatasetInput): Promise<EvalDataset> {
    const existing = await this.adapter.evalDatasets.findOne({name: input.name})
    const version = input.version ?? ((existing?.version ?? 0) + 1)
    const data = {
      name: input.name,
      version,
      cases: input.cases,
      defaultScorers: input.defaultScorers ?? ["exact", "contains"],
      threshold: input.threshold ?? 0.8,
      pii: input.pii ?? "none",
      signedHash: hashJson({name: input.name, version, cases: input.cases}),
    }
    if (existing) return (await this.adapter.evalDatasets.update(existing.id, data))!
    return this.adapter.evalDatasets.create(data)
  }

  async dataset(name: string): Promise<EvalDataset> {
    const dataset = await this.adapter.evalDatasets.findOne({name})
    if (!dataset) throw new AiError(AI_ERRORS.EVAL_INCONCLUSIVE, {dataset: name, hint: "Dataset introuvable."})
    return dataset
  }

  /** Parse a JSONL dataset (one case per line). */
  parseJsonl(content: string): EvalCase[] {
    return content.split(/\r?\n/).filter(line => line.trim()).map((line, index) => {
      const parsed = JSON.parse(line)
      return {
        id: parsed.id ?? `case-${index + 1}`,
        input: parsed.input ?? parsed.prompt ?? "",
        expected: parsed.expected ?? parsed.output,
        expectedSchema: parsed.expectedSchema,
        scorers: parsed.scorers,
        tags: parsed.tags,
        governance: parsed.governance,
      }
    })
  }

  score(case_: EvalCase, output: string, scorers: string[]): Record<string, number> {
    const scores: Record<string, number> = {}
    for (const scorer of scorers) {
      if (scorer === "exact") {
        scores.exact = case_.expected !== undefined && output.trim() === case_.expected.trim() ? 1 : 0
      } else if (scorer === "contains") {
        scores.contains = case_.expected !== undefined && output.toLowerCase().includes(case_.expected.toLowerCase()) ? 1 : 0
      } else if (scorer === "schema") {
        if (!case_.expectedSchema) scores.schema = 1
        else {
          const parsed = extractJson(output)
          scores.schema = parsed !== undefined && validateSchema(parsed, case_.expectedSchema).valid ? 1 : 0
        }
      } else if (scorer.startsWith("regex:")) {
        scores[scorer] = new RegExp(scorer.slice(6)).test(output) ? 1 : 0
      } else if (scorer.startsWith("numeric:")) {
        const tolerance = Number(scorer.slice(8)) || 0
        const actual = Number(output)
        const expected = Number(case_.expected)
        scores[scorer] = Number.isFinite(actual) && Math.abs(actual - expected) <= tolerance ? 1 : 0
      } else if (scorer === "judge") {
        // A judge score must be provided by a calibrated judge; the offline
        // deterministic runner uses lexical overlap as a labelled proxy.
        const expected = (case_.expected ?? "").toLowerCase()
        const actual = output.toLowerCase()
        const overlap = expected ? expected.split(/\s+/).filter(word => actual.includes(word)).length / expected.split(/\s+/).length : 0
        scores.judge = Math.max(0, Math.min(1, overlap))
      } else {
        scores[scorer] = 0
      }
    }
    return scores
  }

  async run(datasetName: string, options: RunOptions = {}): Promise<EvalRun> {
    const dataset = await this.dataset(datasetName)
    const seed = options.seed ?? 42
    const scorers = dataset.defaultScorers
    if (scorers.includes("judge") && options.judgeAgreement !== undefined && options.judgeAgreement < 0.8) {
      throw new AiError(AI_ERRORS.JUDGE_UNCALIBRATED, {agreement: options.judgeAgreement, threshold: 0.8})
    }
    const startedAt = new Date().toISOString()
    const results: EvalResult[] = []
    let cost = 0
    for (const testCase of dataset.cases) {
      if (options.budget !== undefined && cost >= options.budget) {
        throw new AiError(AI_ERRORS.EVAL_BUDGET_EXCEEDED, {budget: options.budget, cost})
      }
      const started = Date.now()
      const response = await this.runner.chat({
        model: options.model,
        provider: options.provider,
        promptName: options.promptName,
        promptVersion: options.promptVersion,
        messages: [{role: "user", content: testCase.input}],
        seed,
        temperature: 0,
        cache: false,
      }, {tenantId: options.tenantId})
      const latencyMs = Date.now() - started
      cost += response.cost.amount
      const caseScorers = testCase.scorers ?? scorers
      const scores = this.score(testCase, response.content, caseScorers)
      if (caseScorers.includes("judge") && options.judgeAgreement === undefined) {
        const calibration = this.calibrations.get("default")
        if (calibration && !calibration.calibrated) {
          throw new AiError(AI_ERRORS.JUDGE_UNCALIBRATED, {judge: "default", agreement: calibration.agreement})
        }
      }
      results.push({
        caseId: testCase.id,
        output: response.content,
        scores,
        cost: response.cost.amount,
        latencyMs,
        model: response.model,
        promptVersion: response.promptVersion ?? null,
        trace: {
          seed,
          provider: response.provider,
          route: response.route?.selected,
          guardrails: response.guardrails.map(decision => decision.rule),
        },
        quarantined: testCase.tags?.includes("unstable") ?? false,
      })
    }
    const stable = results.filter(result => !result.quarantined)
    const aggregate: Record<string, number> = {}
    for (const scorer of scorers) {
      const values = stable.map(result => result.scores[scorer] ?? 0)
      aggregate[scorer] = mean(values)
    }
    aggregate.latencyP95 = percentile(results.map(result => result.latencyMs), 95)
    aggregate.score = mean(Object.values(aggregate).filter(value => value <= 1))
    let baseline: EvalRun | null = null
    let comparison: EvalRun["comparison"] = null
    if (options.baselineId) {
      baseline = await this.adapter.evalRuns.findById(options.baselineId)
      if (!baseline) throw new AiError(AI_ERRORS.EVAL_INCONCLUSIVE, {baselineId: options.baselineId})
      const deltas = stable.map(result => {
        const reference = baseline!.results.find(candidate => candidate.caseId === result.caseId)
        const score = mean(Object.values(result.scores))
        const baselineScore = reference ? mean(Object.values(reference.scores)) : 0
        return score - baselineScore
      })
      const delta = mean(deltas)
      const interval = bootstrapConfidenceInterval(deltas, {seed, confidence: 0.95})
      const significant = interval[1] < 0 || interval[0] > 0
      const regressed = delta < -dataset.threshold && significant
      comparison = {delta, confidenceInterval: interval, significant, regressed}
    }
    const passed = comparison
      ? !comparison.regressed
      : (aggregate.score ?? 0) >= dataset.threshold
    const run = await this.adapter.evalRuns.create({
      datasetId: dataset.id,
      datasetVersion: dataset.version,
      status: passed ? "passed" : "failed",
      seed,
      model: options.model ?? "default",
      provider: options.provider ?? "default",
      promptVersion: options.promptVersion !== undefined ? String(options.promptVersion) : null,
      results,
      aggregate,
      baselineId: baseline?.id ?? null,
      comparison,
      exitCode: passed ? 0 : 1,
      cost,
      startedAt,
      finishedAt: new Date().toISOString(),
    })
    return run
  }

  /** CI gate: throws a stable error when a regression blocks the build. */
  async gate(run: EvalRun): Promise<EvalRun> {
    const dataset = await this.adapter.evalDatasets.findById(run.datasetId)
    if (!run.comparison?.regressed) return run
    const failed = run.results.filter(result => mean(Object.values(result.scores)) < (dataset?.threshold ?? 0.8))
    throw new AiError(AI_ERRORS.EVAL_REGRESSION, {
      runId: run.id,
      delta: run.comparison.delta,
      confidenceInterval: run.comparison.confidenceInterval,
      failedCases: failed.map(result => result.caseId),
    })
  }

  async calibrateJudge(judge: string, samples: Array<{human: number; judge: number}>): Promise<JudgeCalibration> {
    const agreement = samples.length === 0
      ? 0
      : samples.filter(sample => Math.abs(sample.human - sample.judge) <= 0.2).length / samples.length
    const calibration = {judge, agreement, calibrated: agreement >= 0.8, samples: samples.length, threshold: 0.8}
    this.calibrations.set(judge, calibration)
    return calibration
  }

  async recordFeedback(input: {requestId: string; tenantId?: string; rating?: number; comment?: string; labels?: string[]}): Promise<Feedback> {
    return this.adapter.feedback.create({
      requestId: input.requestId,
      tenantId: input.tenantId ?? null,
      rating: input.rating,
      comment: input.comment ?? null,
      labels: input.labels ?? [],
    })
  }

  async sampleOnline(requestId: string, rate: number): Promise<boolean> {
    if (rate <= 0) return false
    const bucket = parseInt(hashJson(requestId).slice(-4), 16) % 100
    return bucket < rate * 100
  }

  async listRuns(limit = 50): Promise<EvalRun[]> {
    return this.adapter.evalRuns.findMany({}, {orderBy: "createdAt", order: "desc", limit})
  }

  async report(runId: string): Promise<{run: EvalRun; passed: number; failed: number; quarantined: number}> {
    const run = await this.adapter.evalRuns.findById(runId)
    if (!run) throw new AiError(AI_ERRORS.EVAL_INCONCLUSIVE, {runId})
    return {
      run,
      passed: run.results.filter(result => !result.quarantined && mean(Object.values(result.scores)) >= 0.5).length,
      failed: run.results.filter(result => !result.quarantined && mean(Object.values(result.scores)) < 0.5).length,
      quarantined: run.results.filter(result => result.quarantined).length,
    }
  }

  statisticalSummary(run: EvalRun): {mean: number; confidenceInterval: [number, number]} {
    const values = run.results.filter(result => !result.quarantined).map(result => mean(Object.values(result.scores)))
    return {mean: mean(values), confidenceInterval: bootstrapConfidenceInterval(values, {seed: run.seed})}
  }

  significance(control: EvalRun, treatment: EvalRun): {z: number; significant: boolean} {
    const size = Math.min(control.results.length, treatment.results.length)
    const controlMean = mean(control.results.map(result => mean(Object.values(result.scores))))
    const treatmentMean = mean(treatment.results.map(result => mean(Object.values(result.scores))))
    return proportionalSignificance(controlMean, treatmentMean, size)
  }
}
