import {CommandHandler, QueryHandler} from "raiton/cqrs"
import {AiRuntime, type AiKernel} from "../kernel.ts"
import type {AiContext, CapabilityKind, ChatInput} from "../types.ts"
import * as C from "./contracts.ts"

function kernel(): AiKernel {
  return AiRuntime.require()
}

function contextOf(payload: Record<string, any>): AiContext {
  return {
    tenantId: payload.tenantId,
    principalId: payload.principalId,
    organizationId: payload.organizationId,
    keyId: payload.keyId,
    correlationId: payload.correlationId,
    idempotencyKey: payload.idempotencyKey,
    locale: payload.locale,
    scopes: payload.scopes,
  }
}

function chatInput(payload: Record<string, any>): ChatInput {
  return {
    provider: payload.provider,
    model: payload.model,
    messages: payload.messages,
    prompt: payload.prompt,
    promptName: payload.promptName,
    promptVersion: payload.promptVersion,
    variables: payload.variables,
    tools: payload.tools,
    toolChoice: payload.toolChoice,
    temperature: payload.temperature,
    maxTokens: payload.maxTokens,
    seed: payload.seed,
    responseSchema: payload.responseSchema,
    stream: payload.stream,
    cache: payload.cache,
    explain: payload.explain,
    idempotencyKey: payload.idempotencyKey,
  }
}

// Gateway -------------------------------------------------------------------

@CommandHandler(C.ChatCommand)
export class ChatHandler {
  async handle(message: any) { return kernel().gateway.chat(chatInput(message.payload), contextOf(message.payload)) }
}
@CommandHandler(C.ChatStreamCommand)
export class ChatStreamHandler {
  async handle(message: any) { return kernel().gateway.chatStream(chatInput(message.payload), contextOf(message.payload)) }
}
@QueryHandler(C.StreamReplayQuery)
export class StreamReplayHandler {
  async handle(message: any) {
    const ai = kernel()
    return {
      session: await ai.streams.session(message.payload.sessionId),
      events: await ai.streams.replay(message.payload.sessionId, message.payload.lastEventId ?? -1),
    }
  }
}
@CommandHandler(C.StreamCancelCommand)
export class StreamCancelHandler {
  async handle(message: any) { return kernel().streams.cancel(message.payload.sessionId) }
}
@CommandHandler(C.EmbedCommand)
export class EmbedHandler {
  async handle(message: any) { return kernel().gateway.embed({...message.payload}, contextOf(message.payload)) }
}
@CommandHandler(C.RerankCommand)
export class RerankHandler {
  async handle(message: any) { return kernel().gateway.rerank({...message.payload}, contextOf(message.payload)) }
}
@CommandHandler(C.ImageCommand)
export class ImageHandler {
  async handle(message: any) { return kernel().gateway.image({...message.payload}, contextOf(message.payload)) }
}
@CommandHandler(C.TranscribeCommand)
export class TranscribeHandler {
  async handle(message: any) { return kernel().gateway.transcribe({...message.payload}, contextOf(message.payload)) }
}
@CommandHandler(C.SpeechCommand)
export class SpeechHandler {
  async handle(message: any) { return kernel().gateway.speak({...message.payload}, contextOf(message.payload)) }
}
@CommandHandler(C.ModerateCommand)
export class ModerateHandler {
  async handle(message: any) { return kernel().gateway.moderate({...message.payload}, contextOf(message.payload)) }
}
@CommandHandler(C.RouteExplainCommand)
export class RouteExplainHandler {
  async handle(message: any) { return kernel().gateway.explain({...message.payload}, contextOf(message.payload)) }
}

// Prompts -------------------------------------------------------------------

@CommandHandler(C.PublishPromptCommand)
export class PublishPromptHandler {
  async handle(message: any) {
    const result = await kernel().prompts.publish(message.payload.prompt, {
      reviewer: message.payload.reviewer,
      changelog: message.payload.changelog,
      activate: message.payload.activate,
      retireAt: message.payload.retireAt,
    })
    await kernel().logEvent("AiPromptPublished", {prompt: result.name, version: result.version, hash: result.hash, signature: result.signature}, contextOf(message.payload))
    return result
  }
}
@CommandHandler(C.ActivatePromptCommand)
export class ActivatePromptHandler {
  async handle(message: any) {
    const result = await kernel().prompts.activate(message.payload.name, message.payload.version, {
      reviewer: message.payload.reviewer,
      rollout: {percentage: message.payload.percentage ?? 100, channel: message.payload.channel},
    })
    return result
  }
}
@CommandHandler(C.DeprecatePromptCommand)
export class DeprecatePromptHandler {
  async handle(message: any) { return kernel().prompts.deprecate(message.payload.name, message.payload.retireAt) }
}
@CommandHandler(C.RollbackPromptCommand)
export class RollbackPromptHandler {
  async handle(message: any) { return kernel().prompts.rollback(message.payload.name, message.payload.version) }
}
@CommandHandler(C.LintPromptCommand)
export class LintPromptHandler {
  async handle(message: any) { return kernel().prompts.lint(message.payload.prompt) }
}
@QueryHandler(C.DiffPromptCommand)
export class DiffPromptHandler {
  async handle(message: any) { return kernel().prompts.diff(message.payload.name, message.payload.from, message.payload.to) }
}
@QueryHandler(C.ListPromptsQuery)
export class ListPromptsHandler {
  async handle(message: any) { return kernel().prompts.list(message.payload.name) }
}

// Models and policies -------------------------------------------------------

@QueryHandler(C.ListModelsQuery)
export class ListModelsHandler {
  async handle(message: any) { return kernel().catalog.list({provider: message.payload.provider, capability: message.payload.capability}) }
}
@QueryHandler(C.ExplainModelQuery)
export class ExplainModelHandler {
  async handle(message: any) { return kernel().catalog.explain(message.payload.model) }
}
@QueryHandler(C.PriceBookQuery)
export class PriceBookHandler {
  async handle() { return kernel().catalog.priceBook() }
}
@QueryHandler(C.ListProvidersQuery)
export class ListProvidersHandler {
  async handle() { return kernel().providers.healthAll() }
}
@QueryHandler(C.ProviderHealthQuery)
export class ProviderHealthHandler {
  async handle(message: any) {
    const result = message.payload.provider
      ? await kernel().providers.health(message.payload.provider)
      : await kernel().providers.healthAll()
    return result
  }
}
@CommandHandler(C.DefineRoutePolicyCommand)
export class DefineRoutePolicyHandler {
  async handle(message: any) { return kernel().router.definePolicy(message.payload) }
}
@QueryHandler(C.ListPoliciesQuery)
export class ListPoliciesHandler {
  async handle() {
    const kernel = AiRuntime.require()
    return {
      routing: await kernel.adapter.routePolicies.findMany(),
      guardrails: await kernel.adapter.guardrailPolicies.findMany(),
      killSwitches: await kernel.adapter.killSwitches.findMany(),
    }
  }
}
@CommandHandler(C.ActivateKillSwitchCommand)
export class ActivateKillSwitchHandler {
  async handle(message: any) { return kernel().governance.activateKillSwitch(message.payload) }
}
@CommandHandler(C.DeactivateKillSwitchCommand)
export class DeactivateKillSwitchHandler {
  async handle(message: any) { return kernel().governance.deactivateKillSwitch(message.payload.id, message.payload.actorId) }
}

// Usage and cache -----------------------------------------------------------

@QueryHandler(C.UsageSummaryQuery)
export class UsageSummaryHandler {
  async handle(message: any) { return kernel().usage.summary(message.payload.tenantId) }
}
@QueryHandler(C.ListUsageQuery)
export class ListUsageHandler {
  async handle(message: any) {
    const {limit, offset, ...filter} = message.payload
    return kernel().usage.list(filter, limit ?? 50, offset ?? 0)
  }
}
@QueryHandler(C.ExportUsageQuery)
export class ExportUsageHandler {
  async handle(message: any) { return kernel().usage.exportChargeback(message.payload) }
}
@QueryHandler(C.ForecastCostQuery)
export class ForecastCostHandler {
  async handle(message: any) { return kernel().usage.forecast(message.payload.tenantId) }
}
@QueryHandler(C.CacheStatsQuery)
export class CacheStatsHandler {
  async handle() { return kernel().cache.statsSnapshot() }
}
@CommandHandler(C.PurgeCacheCommand)
export class PurgeCacheHandler {
  async handle(message: any) { return {purged: await kernel().cache.invalidate(message.payload)} }
}

// Evals and experiments -----------------------------------------------------

@CommandHandler(C.CreateDatasetCommand)
export class CreateDatasetHandler {
  async handle(message: any) { return kernel().evals.createDataset(message.payload) }
}
@CommandHandler(C.RunEvalCommand)
export class RunEvalHandler {
  async handle(message: any) {
    const {dataset, ...options} = message.payload
    const run = await kernel().evals.run(dataset, options)
    await kernel().logEvent("AiEvalCompleted", {
      runId: run.id,
      dataset,
      status: run.status,
      exitCode: run.exitCode,
    }, contextOf(message.payload))
    return run
  }
}
@QueryHandler(C.ListEvalsQuery)
export class ListEvalsHandler {
  async handle(message: any) { return kernel().evals.listRuns(message.payload.limit) }
}
@QueryHandler(C.EvalReportQuery)
export class EvalReportHandler {
  async handle(message: any) { return kernel().evals.report(message.payload.runId) }
}
@CommandHandler(C.CreateExperimentCommand)
export class CreateExperimentHandler {
  async handle(message: any) { return kernel().experiments.create(message.payload) }
}
@CommandHandler(C.StartExperimentCommand)
export class StartExperimentHandler {
  async handle(message: any) { return kernel().experiments.start(message.payload.name) }
}
@CommandHandler(C.StopExperimentCommand)
export class StopExperimentHandler {
  async handle(message: any) { return kernel().experiments.stop(message.payload.name, message.payload.reason) }
}
@QueryHandler(C.AssignExperimentQuery)
export class AssignExperimentHandler {
  async handle(message: any) { return kernel().experiments.assign(message.payload.name, message.payload) }
}
@QueryHandler(C.ListExperimentsQuery)
export class ListExperimentsHandler {
  async handle() { return kernel().experiments.list() }
}

// Batches -------------------------------------------------------------------

@CommandHandler(C.SubmitBatchCommand)
export class SubmitBatchHandler {
  async handle(message: any) {
    const {items, ...input} = message.payload
    return kernel().batches.submit({...input, items, context: contextOf(message.payload)})
  }
}
@CommandHandler(C.ProcessBatchCommand)
export class ProcessBatchHandler {
  async handle(message: any) { return kernel().batches.process(message.payload.jobId, {maxItems: message.payload.maxItems}) }
}
@CommandHandler(C.CancelBatchCommand)
export class CancelBatchHandler {
  async handle(message: any) { return kernel().batches.cancel(message.payload.jobId) }
}
@QueryHandler(C.ListBatchesQuery)
export class ListBatchesHandler {
  async handle() { return kernel().batches.list() }
}
@QueryHandler(C.ExportBatchQuery)
export class ExportBatchHandler {
  async handle(message: any) { return kernel().batches.export(message.payload.jobId) }
}

// Governance, health and compat --------------------------------------------

@QueryHandler(C.HealthQuery)
export class HealthHandler {
  async handle() { return kernel().health() }
}
@QueryHandler(C.AuditListQuery)
export class AuditListHandler {
  async handle(message: any) { return kernel().governance.listAudit(message.payload.limit) }
}
@QueryHandler(C.ExportSubjectQuery)
export class ExportSubjectHandler {
  async handle(message: any) { return kernel().governance.exportSubject(contextOf(message.payload)) }
}
@CommandHandler(C.EraseSubjectCommand)
export class EraseSubjectHandler {
  async handle(message: any) { return kernel().governance.eraseSubject(contextOf(message.payload)) }
}
@CommandHandler(C.RecordFeedbackCommand)
export class RecordFeedbackHandler {
  async handle(message: any) { return kernel().evals.recordFeedback(message.payload) }
}
@CommandHandler(C.CompatChatCommand)
export class CompatChatHandler {
  async handle(message: any) { return kernel().compat.chatCompletions(message.payload.body, contextOf(message.payload)) }
}
@CommandHandler(C.CompatEmbeddingsCommand)
export class CompatEmbeddingsHandler {
  async handle(message: any) { return kernel().compat.embeddings(message.payload.body, contextOf(message.payload)) }
}
@QueryHandler(C.CompatModelsQuery)
export class CompatModelsHandler {
  async handle() { return kernel().compat.models() }
}
