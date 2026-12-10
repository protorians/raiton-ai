import "reflect-metadata"
import {describe, expect, it} from "bun:test"
import fs from "node:fs"
import path from "node:path"
import {resolveArtifacts} from "raiton/core"
import * as artifacts from "../source/artifacts.ts"

const packageRoot = path.join(import.meta.dir, "..")

describe("artifact bridge", () => {
  it("declares the artifact bridge entry point", () => {
    const packageJson = JSON.parse(fs.readFileSync(path.join(packageRoot, "package.json"), "utf-8"))
    expect(packageJson.raiton?.artifacts).toBe("./source/artifacts.ts")
    expect(fs.existsSync(path.join(packageRoot, "source/artifacts.ts"))).toBe(true)
  })

  it("exposes the plugin, health and mountable artifacts", () => {
    expect(artifacts.AiPlugin).toBeDefined()
    expect(typeof artifacts.aiHealth).toBe("function")
    expect(artifacts.GatewayController).toBeDefined()
    expect(artifacts.AiAdminController).toBeDefined()
    expect(artifacts.AiMaintenanceScheduler).toBeDefined()
    expect(artifacts.AiMcpServer).toBeDefined()
    expect(artifacts.AI_EVENTS).toBeDefined()
  })

  it("is mountable by the Raiton bridge classifier", () => {
    const resolved = resolveArtifacts(artifacts)
    expect(resolved.find(artifact => artifact.name === "AiPlugin")?.kind).toBe("plugin")
    expect(resolved.find(artifact => artifact.name === "GatewayController")?.kind).toBe("controller")
    expect(resolved.find(artifact => artifact.name === "AiMcpServer")?.kind).toBe("mcp")
    expect(resolved.find(artifact => artifact.name === "AiMaintenanceScheduler")?.kind).toBe("scheduler")
  })
})
