import "reflect-metadata"
import fs from "node:fs"
import path from "node:path"
import {pathToFileURL} from "node:url"
import {Plugin} from "raiton/framework"
import {Application, RaitonConfig} from "raiton/core"
import type {PluginScope} from "raiton/core"
import type {AiAdapter, AiHealthReport, AiModuleConfigInput} from "./types.ts"
import {MemoryAiAdapter} from "./adapters/memory.ts"
import {AiRuntime, type AiKernel} from "./kernel.ts"
import {loadProjectConfig, normalizeCapability, resolveAiConfig, validateCapabilityComposition, validateSecrets} from "./config.ts"
import {AI_EVENTS} from "./events.ts"
import {AiError, AI_ERRORS} from "./errors.ts"
import {capabilitiesForPath} from "./capabilities.ts"

function pathOf(context: any): string {
  const raw = context?.req?.url ?? context?.req?.path ?? "/"
  try {
    return new URL(String(raw), "http://raiton.local").pathname
  } catch {
    return String(raw).split("?")[0]
  }
}

let providedAdapter: AiAdapter | (() => AiAdapter) | null = null
let lastKernel: AiKernel | null = null

export function setAiAdapter(adapter: AiAdapter | (() => AiAdapter) | null): void {
  providedAdapter = adapter
}

export function getAiAdapter(): AiAdapter {
  if (!providedAdapter) return new MemoryAiAdapter()
  return typeof providedAdapter === "function" ? providedAdapter() : providedAdapter
}

export function getAiKernel(): AiKernel | null {
  return lastKernel
}

async function moduleConfig(project: Record<string, any>): Promise<AiModuleConfigInput> {
  const ai = project.ai ?? {}
  const nested = ai.module ?? project.aiModule ?? {}
  const adapter = ai.adapter
  if (adapter && typeof adapter === "object" && typeof adapter.transaction === "function") {
    providedAdapter = adapter as AiAdapter
  }
  const fileConfig = await loadProjectConfig(process.cwd())
  return {...fileConfig, ...nested} as AiModuleConfigInput
}

async function generatedAdapter(config: ReturnType<typeof resolveAiConfig>, project: Record<string, any>): Promise<AiAdapter | undefined> {
  if (providedAdapter) return undefined
  const orm = config.persistence.orm
  if (!orm) return undefined
  const candidates = [
    path.join("source", "ai", "persistence", orm, "adapter.ts"),
    path.join(config.persistence.directory ?? "source/database", "ai", "persistence", orm, "adapter.ts"),
    path.join("source", "ai", "persistence", "adapter.ts"),
  ]
  for (const candidate of candidates) {
    if (!fs.existsSync(candidate)) continue
    try {
      const module = await import(pathToFileURL(path.resolve(candidate)).href)
      const factoryName = Object.keys(module).find(key => /^create.*AiAdapter$/.test(key))
      const token = (typeof project.orm === "string" ? project.orm : project.orm?.token) ?? orm
      const provider = Application.container.get(token) as any
      const db = provider?.db ?? provider?.client ?? provider?.connection ?? provider
      if (module.default && typeof module.default.transaction === "function") return module.default as AiAdapter
      if (factoryName && typeof module[factoryName] === "function") {
        if (!db) throw new Error(`Le provider ORM "${token}" est introuvable dans le conteneur.`)
        const adapter = module[factoryName](db)
        if (adapter && typeof adapter.transaction === "function") return adapter as AiAdapter
      }
      throw new Error(`Le fichier ${candidate} n'expose pas de fabrique d'adaptateur.`)
    } catch (error: any) {
      throw new AiError(AI_ERRORS.ADAPTER_INCOMPLETE, {
        file: candidate,
        message: error?.message ?? String(error),
        hint: "Générez le kit ORM Raiton et vérifiez le token du provider.",
      })
    }
  }
  return undefined
}

/** Idempotent module plugin: configures the kernel and publishes lifecycle events. */
@Plugin({name: "raiton-ai"})
export class AiPlugin {
  async setup(scope: PluginScope): Promise<void> {
    const project = RaitonConfig.toObject() as Record<string, any>
    const input = await moduleConfig(project)
    const config = resolveAiConfig(input)
    const aiEnabled = project.ai?.enabled !== false
    validateCapabilityComposition(config)
    if (aiEnabled) validateSecrets(config)

    const configuredAdapter = await generatedAdapter(config, project)
    if (!configuredAdapter && config.persistence.orm && process.env.NODE_ENV === "production") {
      throw new AiError(AI_ERRORS.ADAPTER_INCOMPLETE, {
        orm: config.persistence.orm,
        hint: "Générez l'adaptateur ou fournissez-le via ai.adapter / setAiAdapter().",
      })
    }
    const adapter = configuredAdapter ?? getAiAdapter()
    const kernel = AiRuntime.configure(config, {adapter, validateSecrets: aiEnabled})
    lastKernel = kernel
    await kernel.seed()

    scope.addHook("onStart", async () => {
      await kernel.logEvent("AiStarted", {
        capabilities: config.capabilities,
        adapter: kernel.adapter.name,
        contractVersion: "1.0.0",
      }, {})
    })

    if (typeof (scope as any).use === "function") {
      ;(scope as any).use(async ({context, next}: any) => {
        context.state.aiModule = {
          name: "@raiton/ai",
          capabilities: config.capabilities,
          adapter: kernel.adapter.name,
        }
        const pathname = pathOf(context)
        const missing = capabilitiesForPath(pathname).filter(capability => !config.capabilities.includes(capability))
        if (missing.length) {
          // A disabled capability is dismantled at the edge: the route may be
          // compiled but it is not reachable and never reaches a service.
          context.reply.status(AI_ERRORS.CAPABILITY_DISABLED.status)
          return context.reply.send({
            error: true,
            code: AI_ERRORS.CAPABILITY_DISABLED.code,
            status: AI_ERRORS.CAPABILITY_DISABLED.status,
            statusCode: AI_ERRORS.CAPABILITY_DISABLED.status,
            message: AI_ERRORS.CAPABILITY_DISABLED.message,
            retryable: false,
            remediation: AI_ERRORS.CAPABILITY_DISABLED.remediation,
            docsUrl: AI_ERRORS.CAPABILITY_DISABLED.docsUrl,
            details: {capabilities: missing, surface: "rest"},
          })
        }
        return next()
      })
    }
  }
}

export async function aiHealth(kernel: AiKernel | null = AiRuntime.current): Promise<AiHealthReport> {
  if (!kernel) {
    return {
      status: "unhealthy",
      mode: "single",
      adapter: "none",
      capabilities: [],
      contractVersion: "1.0.0",
      migrations: {applied: 0, pending: ["kernel"]},
      providers: [],
      checks: [{name: "kernel", status: "fail", message: "Kernel non configuré", remediation: "Montez AiPlugin ou appelez AiRuntime.configure()."}],
    }
  }
  return kernel.health()
}

export {AI_EVENTS}
