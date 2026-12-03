import "reflect-metadata"
import {describe, expect, it} from "bun:test"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import {AiCliService} from "../source/cli/service.ts"

function project(): string {
  const workdir = fs.mkdtempSync(path.join(os.tmpdir(), "raiton-ai-cli-"))
  fs.writeFileSync(path.join(workdir, "package.json"), JSON.stringify({name: "demo", type: "module"}))
  return workdir
}

describe("CLI golden path", () => {
  it("initialises the fake preset without a key and produces versionable artifacts", async () => {
    const workdir = project()
    const service = new AiCliService(workdir)
    const init = await service.init({preset: "fake", yes: true})
    expect(init.code).toBe(0)
    for (const file of [
      "raiton-ai.config.json",
      "raiton.config.ts",
      "main.console.ts",
      "source/ai/plugin.ts",
      "ai/prompts/demo.prompt.ts",
      "ai/evals/demo.jsonl",
      "raiton-ai.persistence.json",
    ]) {
      expect(fs.existsSync(path.join(workdir, file))).toBe(true)
    }
    const config = JSON.parse(fs.readFileSync(path.join(workdir, "raiton-ai.config.json"), "utf-8"))
    expect(config.defaultProvider).toBe("fake")
  })

  it("runs doctor, chat, embed, eval and route offline with stable exit codes", async () => {
    const workdir = project()
    const service = new AiCliService(workdir)
    await service.init({preset: "fake", yes: true})
    const doctor = await service.doctor({})
    expect(doctor.code).toBe(0)
    expect((doctor.data as any).status).toBe("healthy")
    const chat = await service.chat({text: "Résume ce texte en une phrase.", provider: "fake", explain: true})
    expect(chat.code).toBe(0)
    expect(chat.message).toContain("Route:")
    const embed = await service.embed({text: "bonjour", provider: "fake"})
    expect(embed.code).toBe(0)
    const evaluation = await service.eval({dataset: "./ai/evals/demo.jsonl", provider: "fake"})
    expect(evaluation.code).toBe(0)
    const route = await service.route("explain", {capability: "chat", prompt: "bonjour"})
    expect(route.code).toBe(0)
  })

  it("lists the documented presets and capabilities", async () => {
    const workdir = project()
    const service = new AiCliService(workdir)
    const result = await service.capabilities({})
    expect(result.code).toBe(0)
    const ids = (result.data as any[]).map(entry => entry.id)
    expect(ids).toEqual(expect.arrayContaining(["providers", "models", "routing", "prompts", "guardrails", "usage", "cache", "evals"]))
  })

  it("refuses destructive cache purge without confirmation", async () => {
    const workdir = project()
    const service = new AiCliService(workdir)
    await service.init({preset: "fake", yes: true})
    const purge = await service.cache("purge", {})
    expect(purge.code).toBe(5)
  })

  it("adds and removes capabilities idempotently", async () => {
    const workdir = project()
    const service = new AiCliService(workdir)
    await service.init({preset: "fake", yes: true, capabilities: ["providers", "models"]})
    const added = await service.add(["routing", "cache"])
    expect(added.code).toBe(0)
    expect((added.data as any).capabilities).toEqual(expect.arrayContaining(["routing", "cache"]))
    const removed = await service.remove(["cache"])
    expect((removed.data as any).capabilities).not.toContain("cache")
  })

  it("generates ORM artifacts and a full adapter from the CLI", async () => {
    const workdir = project()
    const service = new AiCliService(workdir)
    await service.init({preset: "fake", yes: true})
    const generated = await service.generate({orm: "prisma", dialect: "postgres", entity: "AiProvider", json: true})
    expect(generated.code).toBe(0)
    expect(fs.existsSync(path.join(workdir, "source/ai/persistence/prisma/adapter.ts"))).toBe(true)
    expect(fs.existsSync(path.join(workdir, "source/ai/persistence/prisma/ai_provider.model.ts"))).toBe(true)
    const manifest = JSON.parse(fs.readFileSync(path.join(workdir, "raiton-ai.persistence.json"), "utf-8"))
    expect(manifest.entities.some((entity: any) => entity.name === "AiProvider")).toBe(true)
    expect(manifest.adapter.path).toContain("adapter.ts")
  })

  it("honours --dry-run without calling the provider", async () => {
    const workdir = project()
    const service = new AiCliService(workdir)
    await service.init({preset: "fake", yes: true})
    const dry = await service.chat({text: "Bonjour", provider: "fake", dryRun: true, json: true})
    expect(dry.code).toBe(0)
    expect((dry.data as any).dryRun).toBe(true)
    expect((dry.data as any).route.selected).toBe("fake-chat")
  })

  it("streams typed events and returns the assembled content", async () => {
    const workdir = project()
    const service = new AiCliService(workdir)
    await service.init({preset: "fake", yes: true})
    const streamed = await service.chat({text: "Bonjour", provider: "fake", stream: true, json: true})
    expect(streamed.code).toBe(0)
    expect((streamed.data as any).content).toContain("Bonjour")
    expect((streamed.data as any).events.length).toBeGreaterThan(0)
    expect((streamed.data as any).sessionId).toBeDefined()
  })
})
