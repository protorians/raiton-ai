import "reflect-metadata"
import {describe, expect, it} from "bun:test"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import {
  applyPlan,
  buildPlan,
  checkAgainstManifest,
  generationCatalog,
  MANIFEST_FILE,
  readManifest,
  selectEntities,
} from "../source/persistence/generator.ts"
import {CANONICAL_ENTITIES} from "../source/persistence/model.ts"

function tempWorkdir(): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), "raiton-ai-persistence-"))
}

describe("persistence generation", () => {
  it("builds a plan for the active capabilities and only declared entities", () => {
    const workdir = tempWorkdir()
    const plan = buildPlan({
      workdir,
      orm: "prisma",
      dialect: "postgres",
      capabilities: ["providers", "models"],
      artifacts: ["schema", "model", "repository"],
    })
    expect(plan.entities).toContain("AiProvider")
    expect(plan.entities).toContain("AiModel")
    expect(plan.entities).not.toContain("AiBatchJob")
    expect(plan.files.every(file => file.content.includes("@raiton-ai-generated"))).toBe(true)
  })

  it("writes files, a manifest and verifies integrity", () => {
    const workdir = tempWorkdir()
    const options = {
      workdir,
      orm: "generic" as const,
      dialect: "postgres" as const,
      capabilities: ["providers"],
      artifacts: ["model" as const, "schema" as const],
      entity: "AiProvider",
    }
    const plan = buildPlan(options)
    const result = applyPlan(options, plan)
    expect(result.applied.length).toBe(plan.files.length)
    const manifest = readManifest(workdir)
    expect(manifest.manifest).toBeTruthy()
    expect(manifest.manifest!.entities[0].name).toBe("AiProvider")
    expect(fs.existsSync(path.join(workdir, MANIFEST_FILE))).toBe(true)
    expect(checkAgainstManifest(workdir, plan).every(entry => entry.status === "ok")).toBe(true)
  })

  it("refuses to overwrite an unmanaged file", () => {
    const workdir = tempWorkdir()
    const options = {
      workdir,
      orm: "generic" as const,
      capabilities: ["providers"],
      artifacts: ["model" as const],
      entity: "AiProvider",
    }
    const plan = buildPlan(options)
    const target = path.join(workdir, plan.files[0].path)
    fs.mkdirSync(path.dirname(target), {recursive: true})
    fs.writeFileSync(target, "// hand written", "utf-8")
    const applied = applyPlan(options, plan)
    expect(applied.skipped.length).toBe(1)
    expect(fs.readFileSync(target, "utf-8")).toBe("// hand written")
  })

  it("emits one full AiAdapter factory covering every generated repository", () => {
    const workdir = tempWorkdir()
    const plan = buildPlan({
      workdir,
      orm: "prisma",
      dialect: "postgres",
      capabilities: ["providers", "models", "usage"],
      artifacts: ["model", "repository", "adapter"],
    })
    const adapters = plan.files.filter(file => file.artifact === "adapter")
    expect(adapters.length).toBe(1)
    expect(adapters[0].path.endsWith("adapter.ts")).toBe(true)
    expect(adapters[0].content).toContain("createPrismaAiAdapter")
    expect(adapters[0].content).toContain("providers: repository<Provider>")
    expect(adapters[0].content).toContain("usageRecords: repository<UsageRecord>")
    expect(adapters[0].content).toContain("transaction: work => factory.transaction(work)")
    expect(plan.files.some(file => file.path.endsWith(".adapter.ts"))).toBe(false)
  })

  it("records the generated adapter in the manifest", () => {
    const workdir = tempWorkdir()
    const options = {
      workdir,
      orm: "generic" as const,
      dialect: "postgres" as const,
      capabilities: ["providers"],
      artifacts: ["model" as const, "adapter" as const],
      entity: "AiProvider",
    }
    const plan = buildPlan(options)
    applyPlan(options, plan)
    const manifest = readManifest(workdir).manifest
    expect(manifest?.adapter?.path.endsWith("adapter.ts")).toBe(true)
  })

  it("scopes tenant entities with a tenant_id column", () => {
    const request = CANONICAL_ENTITIES.find(entity => entity.name === "AiRequest")!
    const provider = CANONICAL_ENTITIES.find(entity => entity.name === "AiProvider")!
    expect(request.fields.some(field => field.name === "tenant_id")).toBe(true)
    expect(provider.fields.some(field => field.name === "tenant_id")).toBe(false)
  })

  it("lists entities by capability", () => {
    const catalog = generationCatalog(["providers", "models", "usage"])
    const ids = catalog.flatMap(group => group.entities.map(entity => entity.name))
    expect(ids).toEqual(expect.arrayContaining(["AiProvider", "AiModel", "AiUsageRecord"]))
    expect(selectEntities({capabilities: ["providers"]}).some(entity => entity.name === "AiUsageRecord")).toBe(false)
  })
})
