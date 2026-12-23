import {Authenticate} from "raiton/auth"
import {Body, Controllable, Delete, Get, Hookable, Param, Post, Query, Req} from "raiton/framework"
import {Input, Output} from "raiton/contracts"
import {requestContext, run} from "../http/helpers.ts"
import * as C from "../cqrs/contracts.ts"
import {dispatchCommand, dispatchQuery} from "../cqrs/dispatch.ts"
import {
  ActivatePromptBody,
  BatchBody,
  CachePurgeBody,
  DatasetBody,
  DeprecatePromptBody,
  EvalBody,
  ExperimentBody,
  ExperimentStopBody,
  FeedbackBody,
  KillSwitchBody,
  LintPromptBody,
  PromptBody,
  RollbackPromptBody,
  View,
} from "../http/contracts.ts"

@Hookable()
@Controllable("/ai")
export class AiAdminController {
  @Get("/providers")
  @Authenticate("jwt")
  @Output(View)
  providers(@Req() req: any) {
    return run(() => dispatchQuery(C.ListProvidersQuery, {}, requestContext(req)))
  }

  @Get("/providers/health")
  @Authenticate("jwt")
  @Output(View)
  providerHealth(@Query("provider") provider?: string, @Req() req?: any): Promise<any> {
    return run<any>(() => dispatchQuery(C.ProviderHealthQuery, {provider}, requestContext(req)))
  }

  @Get("/usage")
  @Authenticate("jwt")
  @Output(View)
  usage(
    @Query("model") model?: string,
    @Query("provider") provider?: string,
    @Query("from") from?: string,
    @Query("to") to?: string,
    @Query("limit") limit?: string,
    @Query("offset") offset?: string,
    @Req() req?: any,
  ) {
    return run(() => dispatchQuery(C.ListUsageQuery, {
      model,
      provider,
      from,
      to,
      limit: limit ? Number(limit) : 50,
      offset: offset ? Number(offset) : 0,
    }, requestContext(req)))
  }

  @Get("/usage/summary")
  @Authenticate("jwt")
  @Output(View)
  usageSummary(@Req() req: any) {
    return run(() => dispatchQuery(C.UsageSummaryQuery, {}, requestContext(req)))
  }

  @Get("/usage/export")
  @Authenticate("jwt")
  @Output(View)
  exportUsage(@Query("format") format?: string, @Query("from") from?: string, @Query("to") to?: string, @Req() req?: any) {
    return run(() => dispatchQuery(C.ExportUsageQuery, {format, from, to}, requestContext(req)))
  }

  @Get("/cost")
  @Authenticate("jwt")
  @Output(View)
  cost(@Req() req: any) {
    return run(async () => {
      const ctx = requestContext(req)
      const [summary, forecast] = await Promise.all([
        dispatchQuery(C.UsageSummaryQuery, {}, ctx),
        dispatchQuery(C.ForecastCostQuery, {}, ctx),
      ])
      return {summary, forecast}
    })
  }

  @Get("/cache")
  @Authenticate("jwt")
  @Output(View)
  cache(@Req() req: any) {
    return run(() => dispatchQuery(C.CacheStatsQuery, {}, requestContext(req)))
  }

  @Post("/cache/purge")
  @Authenticate("jwt")
  @Input(CachePurgeBody)
  @Output(View)
  purgeCache(@Body() body: any, @Req() req: any) {
    return run(() => dispatchCommand(C.PurgeCacheCommand, body, requestContext(req)))
  }

  @Get("/prompts")
  @Authenticate("jwt")
  @Output(View)
  prompts(@Query("name") name?: string, @Req() req?: any) {
    return run(() => dispatchQuery(C.ListPromptsQuery, {name}, requestContext(req)))
  }

  @Post("/prompts")
  @Authenticate("jwt")
  @Input(PromptBody)
  @Output(View)
  publishPrompt(@Body() body: any, @Req() req: any) {
    return run(() => dispatchCommand(C.PublishPromptCommand, {
      prompt: body,
      reviewer: body.reviewer,
      activate: body.activate,
    }, requestContext(req)))
  }

  @Post("/prompts/:name/activate")
  @Authenticate("jwt")
  @Input(ActivatePromptBody)
  @Output(View)
  activatePrompt(@Param("name") name: string, @Body() body: any, @Req() req: any) {
    return run(() => dispatchCommand(C.ActivatePromptCommand, {
      name,
      version: body.version,
      reviewer: body.reviewer,
      percentage: body.percentage,
      channel: body.channel,
    }, requestContext(req)))
  }

  @Post("/prompts/:name/deprecate")
  @Authenticate("jwt")
  @Input(DeprecatePromptBody)
  deprecatePrompt(@Param("name") name: string, @Body() body: any, @Req() req: any) {
    return run(() => dispatchCommand(C.DeprecatePromptCommand, {name, retireAt: body.retireAt}, requestContext(req)))
  }

  @Post("/prompts/:name/rollback")
  @Authenticate("jwt")
  @Input(RollbackPromptBody)
  rollbackPrompt(@Param("name") name: string, @Body() body: any, @Req() req: any) {
    return run(() => dispatchCommand(C.RollbackPromptCommand, {name, version: body.version}, requestContext(req)))
  }

  @Post("/prompts/lint")
  @Authenticate("jwt")
  @Input(LintPromptBody)
  lintPrompt(@Body() body: any, @Req() req: any) {
    return run(() => dispatchCommand(C.LintPromptCommand, {
      prompt: {...body, messages: body.messages},
    }, requestContext(req)))
  }

  @Get("/evals")
  @Authenticate("jwt")
  @Output(View)
  evals(@Query("limit") limit?: string, @Req() req?: any) {
    return run(() => dispatchQuery(C.ListEvalsQuery, {limit: limit ? Number(limit) : 50}, requestContext(req)))
  }

  @Post("/evals/datasets")
  @Authenticate("jwt")
  @Input(DatasetBody)
  @Output(View)
  createDataset(@Body() body: any, @Req() req: any) {
    return run(() => dispatchCommand(C.CreateDatasetCommand, body, requestContext(req)))
  }

  @Post("/evals/run")
  @Authenticate("jwt")
  @Input(EvalBody)
  @Output(View)
  runEval(@Body() body: any, @Req() req: any) {
    return run(() => dispatchCommand(C.RunEvalCommand, body, requestContext(req)))
  }

  @Get("/experiments")
  @Authenticate("jwt")
  @Output(View)
  experiments(@Req() req: any) {
    return run(() => dispatchQuery(C.ListExperimentsQuery, {}, requestContext(req)))
  }

  @Post("/experiments")
  @Authenticate("jwt")
  @Input(ExperimentBody)
  @Output(View)
  createExperiment(@Body() body: any, @Req() req: any) {
    return run(() => dispatchCommand(C.CreateExperimentCommand, body, requestContext(req)))
  }

  @Post("/experiments/:name/start")
  @Authenticate("jwt")
  startExperiment(@Param("name") name: string, @Req() req: any) {
    return run(() => dispatchCommand(C.StartExperimentCommand, {name}, requestContext(req)))
  }

  @Post("/experiments/:name/stop")
  @Authenticate("jwt")
  @Input(ExperimentStopBody)
  stopExperiment(@Param("name") name: string, @Body() body: any, @Req() req: any) {
    return run(() => dispatchCommand(C.StopExperimentCommand, {name, reason: body.reason}, requestContext(req)))
  }

  @Get("/batches")
  @Authenticate("jwt")
  @Output(View)
  batches(@Req() req: any) {
    return run(() => dispatchQuery(C.ListBatchesQuery, {}, requestContext(req)))
  }

  @Post("/batches")
  @Authenticate("jwt")
  @Input(BatchBody)
  @Output(View)
  submitBatch(@Body() body: any, @Req() req: any) {
    return run(() => dispatchCommand(C.SubmitBatchCommand, body, requestContext(req)))
  }

  @Post("/batches/:id/process")
  @Authenticate("jwt")
  processBatch(@Param("id") id: string, @Req() req: any) {
    return run(() => dispatchCommand(C.ProcessBatchCommand, {jobId: id}, requestContext(req)))
  }

  @Post("/batches/:id/cancel")
  @Authenticate("jwt")
  cancelBatch(@Param("id") id: string, @Req() req: any) {
    return run(() => dispatchCommand(C.CancelBatchCommand, {jobId: id}, requestContext(req)))
  }

  @Get("/policies")
  @Authenticate("jwt")
  @Output(View)
  policies(@Req() req: any) {
    return run(() => dispatchQuery(C.ListPoliciesQuery, {}, requestContext(req)))
  }

  @Post("/policies/kill-switch")
  @Authenticate("jwt")
  @Input(KillSwitchBody)
  @Output(View)
  activateKillSwitch(@Body() body: any, @Req() req: any) {
    return run(() => dispatchCommand(C.ActivateKillSwitchCommand, {
      ...body,
      actorId: requestContext(req).principalId ?? undefined,
    }, requestContext(req)))
  }

  @Delete("/policies/kill-switch/:id")
  @Authenticate("jwt")
  deactivateKillSwitch(@Param("id") id: string, @Req() req: any) {
    return run(() => dispatchCommand(C.DeactivateKillSwitchCommand, {
      id,
      actorId: requestContext(req).principalId ?? undefined,
    }, requestContext(req)))
  }

  @Get("/audit")
  @Authenticate("jwt")
  @Output(View)
  audit(@Query("limit") limit?: string, @Req() req?: any) {
    return run(() => dispatchQuery(C.AuditListQuery, {limit: limit ? Number(limit) : 100}, requestContext(req)))
  }

  @Post("/feedback")
  @Authenticate("jwt")
  @Input(FeedbackBody)
  @Output(View)
  feedback(@Body() body: any, @Req() req: any) {
    return run(() => dispatchCommand(C.RecordFeedbackCommand, body, requestContext(req)))
  }
}
