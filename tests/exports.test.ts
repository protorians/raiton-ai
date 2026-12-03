import "reflect-metadata"
import {describe, expect, it} from "bun:test"
import * as Ai from "../source/index.ts"
import {QUEUE_PROCESSOR_METADATA} from "raiton/queues"
import type {ProcessorMetadataInterface} from "raiton/types"

function processNames(processor: any): string[] {
  const metadata = Reflect.getMetadata(QUEUE_PROCESSOR_METADATA, processor) as ProcessorMetadataInterface | undefined
  return metadata?.processes.map(process => process.name) ?? []
}

describe("public package surface", () => {
  it("exports the kernel, gateway, providers, contracts and controllers", () => {
    expect(Ai.createAiKernel).toBeDefined()
    expect(Ai.AiRuntime).toBeDefined()
    expect(Ai.AiPlugin).toBeDefined()
    expect(Ai.FakeProvider).toBeDefined()
    expect(Ai.MemoryAiAdapter).toBeDefined()
    expect(Ai.ModelCatalog).toBeDefined()
    expect(Ai.Router).toBeDefined()
    expect(Ai.Gateway).toBeDefined()
    expect(Ai.EvalService).toBeDefined()
    expect(Ai.AiError).toBeDefined()
    expect(Ai.ChatCommand).toBeDefined()
    expect(Ai.GatewayController).toBeDefined()
  })

  it("imports the index without breaking queue decorators", () => {
    expect(Ai.AiMaintenanceScheduler).toBeDefined()
    expect(processNames(Ai.AiBatchProcessor)).toEqual(expect.arrayContaining(["batch-run", "eval-run"]))
  })
})
