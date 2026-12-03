import type { AiAdapter, AiContext, Experiment } from "./types.ts"
import {AiError, AI_ERRORS} from "./errors.ts"
import {stableBucket} from "./utils/crypto.ts"

export interface ExperimentInput {
  name: string
  kind: Experiment["kind"]
  variants: Array<{name: string; model?: string; promptVersion?: string; weight: number}>
  stopOn?: Experiment["stopOn"]
  assignmentKey?: string
}

export class ExperimentService {
  constructor(private readonly adapter: AiAdapter) {}

  async create(input: ExperimentInput): Promise<Experiment> {
    const total = input.variants.reduce((sum, variant) => sum + variant.weight, 0)
    if (input.variants.length < 2 || Math.abs(total - 1) > 0.001) {
      throw new AiError(AI_ERRORS.CONFIG_INVALID, {field: "experiment.variants", hint: "Les poids doivent sommer à 1."})
    }
    return this.adapter.experiments.create({
      name: input.name,
      kind: input.kind,
      status: "draft",
      variants: input.variants,
      assignmentKey: input.assignmentKey ?? "principalId",
      stopOn: input.stopOn ?? {},
      exposures: 0,
      stopReason: null,
    })
  }

  async start(name: string): Promise<Experiment> {
    const experiment = await this.require(name)
    return (await this.adapter.experiments.update(experiment.id, {status: "running"}))!
  }

  async stop(name: string, reason: string): Promise<Experiment> {
    const experiment = await this.require(name)
    return (await this.adapter.experiments.update(experiment.id, {status: "stopped", stopReason: reason}))!
  }

  async require(name: string): Promise<Experiment> {
    const experiment = await this.adapter.experiments.findOne({name})
    if (!experiment) throw new AiError(AI_ERRORS.CONFIG_INVALID, {field: "experiment", name})
    return experiment
  }

  /** Stable assignment: the same principal always receives the same variant. */
  async assign(name: string, ctx: AiContext = {}): Promise<{experiment: Experiment; variant: Experiment["variants"][number]; exposureKey: string}> {
    const experiment = await this.require(name)
    if (experiment.status !== "running" && experiment.kind !== "shadow") {
      throw new AiError(AI_ERRORS.EXPERIMENT_STOPPED, {experiment: name, status: experiment.status})
    }
    const key = String((ctx as any)[experiment.assignmentKey] ?? ctx.principalId ?? ctx.tenantId ?? "anonymous")
    const bucket = stableBucket(`${name}:${key}`, 10_000) / 10_000
    let cursor = 0
    let selected = experiment.variants[experiment.variants.length - 1]
    for (const variant of experiment.variants) {
      cursor += variant.weight
      if (bucket < cursor) {
        selected = variant
        break
      }
    }
    await this.adapter.experiments.update(experiment.id, {exposures: experiment.exposures + 1})
    return {experiment, variant: selected, exposureKey: `${name}:${key}:${selected.name}`}
  }

  /** Auto-stop when a safety, cost or quality guard is breached. */
  async evaluateGuard(name: string, metrics: {qualityScore?: number; cost?: number; guardrailBlocked?: boolean}): Promise<{stopped: boolean; reason?: string}> {
    const experiment = await this.require(name)
    if (experiment.status !== "running") return {stopped: false}
    const {stopOn} = experiment
    let reason: string | undefined
    if (stopOn.guardrailBlocked && metrics.guardrailBlocked) reason = "guardrail-blocked"
    else if (stopOn.costAbove !== undefined && (metrics.cost ?? 0) > stopOn.costAbove) reason = "cost-above-threshold"
    else if (stopOn.qualityBelow !== undefined && (metrics.qualityScore ?? 1) < stopOn.qualityBelow) reason = "quality-below-threshold"
    if (!reason) return {stopped: false}
    await this.stop(name, reason)
    return {stopped: true, reason}
  }

  async list(): Promise<Experiment[]> {
    return this.adapter.experiments.findMany({}, {orderBy: "createdAt", order: "desc"})
  }
}
