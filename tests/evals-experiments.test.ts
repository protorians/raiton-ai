import "reflect-metadata"
import {describe, expect, it} from "bun:test"
import {makeKernel} from "./helpers.ts"

const dataset = {
  name: "demo",
  cases: [
    {id: "a", input: "Résume ce texte en une phrase.", expected: "Résumé", scorers: ["contains"]},
    {id: "b", input: "Bonjour", expected: "Bonjour", scorers: ["contains"]},
  ],
  defaultScorers: ["contains"],
  threshold: 0.5,
  pii: "synthetic" as const,
}

describe("evaluations", () => {
  it("runs a deterministic dataset with a stable exit code", async () => {
    const ai = await makeKernel()
    await ai.evals.createDataset(dataset)
    const first = await ai.evals.run("demo", {seed: 7})
    const second = await ai.evals.run("demo", {seed: 7})
    expect(first.exitCode).toBe(0)
    expect(first.status).toBe("passed")
    expect(first.results.map(result => result.output)).toEqual(second.results.map(result => result.output))
    expect(first.results[0].scores.contains).toBe(1)
    expect(first.aggregate.score).toBeGreaterThan(0.5)
  })

  it("quarantines unstable cases", async () => {
    const ai = await makeKernel()
    await ai.evals.createDataset({
      ...dataset,
      name: "unstable",
      cases: [{id: "u", input: "Bonjour", expected: "Bonjour", tags: ["unstable"], scorers: ["contains"]}],
    })
    const run = await ai.evals.run("unstable")
    expect(run.results[0].quarantined).toBe(true)
  })

  it("refuses an uncalibrated judge", async () => {
    const ai = await makeKernel()
    await ai.evals.createDataset({...dataset, name: "judged", defaultScorers: ["judge"]})
    await expect(ai.evals.run("judged", {judgeAgreement: 0.5})).rejects.toMatchObject({
      code: "AI-8004_JUDGE_UNCALIBRATED",
    })
  })

  it("calibrates a judge against a human sample", async () => {
    const ai = await makeKernel()
    const calibration = await ai.evals.calibrateJudge("default", [
      {human: 0.9, judge: 0.85},
      {human: 0.8, judge: 0.82},
      {human: 0.2, judge: 0.3},
    ])
    expect(calibration.calibrated).toBe(true)
    expect(calibration.agreement).toBeGreaterThanOrEqual(0.8)
  })

  it("compares against a baseline with statistical output", async () => {
    const ai = await makeKernel()
    await ai.evals.createDataset(dataset)
    const baseline = await ai.evals.run("demo")
    const compared = await ai.evals.run("demo", {baselineId: baseline.id})
    expect(compared.comparison).toBeDefined()
    expect(compared.comparison!.confidenceInterval.length).toBe(2)
    expect(compared.exitCode).toBe(0)
  })

  it("records human feedback linked to a request", async () => {
    const ai = await makeKernel()
    const feedback = await ai.evals.recordFeedback({requestId: "req-1", rating: 5, comment: "utile"})
    expect(feedback.rating).toBe(5)
  })
})

describe("experiments", () => {
  it("assigns variants stably and stops on quality guard", async () => {
    const ai = await makeKernel()
    await ai.experiments.create({
      name: "exp",
      kind: "ab",
      variants: [{name: "control", weight: 0.5}, {name: "treatment", weight: 0.5}],
      stopOn: {qualityBelow: 0.5, costAbove: 1, guardrailBlocked: true},
    })
    await ai.experiments.start("exp")
    const first = await ai.experiments.assign("exp", {principalId: "user-1"})
    const second = await ai.experiments.assign("exp", {principalId: "user-1"})
    expect(first.variant.name).toBe(second.variant.name)
    const stopped = await ai.experiments.evaluateGuard("exp", {qualityScore: 0.2})
    expect(stopped.stopped).toBe(true)
    expect(stopped.reason).toBe("quality-below-threshold")
  })

  it("rejects invalid variant weights", async () => {
    const ai = await makeKernel()
    await expect(ai.experiments.create({
      name: "bad",
      kind: "ab",
      variants: [{name: "a", weight: 0.2}, {name: "b", weight: 0.2}],
    })).rejects.toMatchObject({code: "AI-1001_CONFIG_INVALID"})
  })
})
