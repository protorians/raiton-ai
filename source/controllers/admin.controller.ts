import {Authenticate} from "raiton/auth"
import {Body, Controllable, Delete, Get, Param, Post, Query, Req} from "raiton/framework"
import {Input, Output} from "raiton/contracts"
import {AiRuntime} from "../kernel.ts"
import {requestContext, run} from "../http/helpers.ts"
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

function ai() {
  return AiRuntime.require()
}

@Controllable("/ai")
export class AiAdminController {
  @Get("/providers")
  @Authenticate("jwt")
  @Output(View)
  providers() {
    return run(() => ai().providers.healthAll())
  }

  @Get("/providers/health")
  @Authenticate("jwt")
  @Output(View)
  providerHealth(@Query("provider") provider?: string): Promise<any> {
    return run<any>(async () => provider ? ai().providers.health(provider) : ai().providers.healthAll())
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
    return run(() => ai().usage.list({
      tenantId: requestContext(req).tenantId,
      model,
      provider,
      from,
      to,
    }, limit ? Number(limit) : 50, offset ? Number(offset) : 0))
  }

  @Get("/usage/summary")
  @Authenticate("jwt")
  @Output(View)
  usageSummary(@Req() req: any) {
    return run(() => ai().usage.summary(requestContext(req).tenantId))
  }

  @Get("/usage/export")
  @Authenticate("jwt")
  @Output(View)
  exportUsage(@Query("format") format?: string, @Query("from") from?: string, @Query("to") to?: string, @Req() req?: any) {
    return run(() => ai().usage.exportChargeback({tenantId: requestContext(req).tenantId, format: format as any, from, to}))
  }

  @Get("/cost")
  @Authenticate("jwt")
  @Output(View)
  cost(@Req() req: any) {
    return run(async () => ({
      summary: await ai().usage.summary(requestContext(req).tenantId),
      forecast: await ai().usage.forecast(requestContext(req).tenantId),
    }))
  }

  @Get("/cache")
  @Authenticate("jwt")
  @Output(View)
  cache() {
    return run(() => ai().cache.statsSnapshot())
  }

  @Post("/cache/purge")
  @Authenticate("jwt")
  @Input(CachePurgeBody)
  @Output(View)
  purgeCache(@Body() body: any) {
    return run(async () => ({purged: await ai().cache.invalidate(body)}))
  }

  @Get("/prompts")
  @Authenticate("jwt")
  @Output(View)
  prompts(@Query("name") name?: string) {
    return run(() => ai().prompts.list(name))
  }

  @Post("/prompts")
  @Authenticate("jwt")
  @Input(PromptBody)
  @Output(View)
  publishPrompt(@Body() body: any, @Req() req: any) {
    return run(() => ai().prompts.publish(body, {reviewer: body.reviewer, activate: body.activate}))
  }

  @Post("/prompts/:name/activate")
  @Authenticate("jwt")
  @Input(ActivatePromptBody)
  @Output(View)
  activatePrompt(@Param("name") name: string, @Body() body: any) {
    return run(() => ai().prompts.activate(name, body.version, {
      reviewer: body.reviewer,
      rollout: {percentage: body.percentage ?? 100, channel: body.channel},
    }))
  }

  @Post("/prompts/:name/deprecate")
  @Authenticate("jwt")
  @Input(DeprecatePromptBody)
  deprecatePrompt(@Param("name") name: string, @Body() body: any) {
    return run(() => ai().prompts.deprecate(name, body.retireAt))
  }

  @Post("/prompts/:name/rollback")
  @Authenticate("jwt")
  @Input(RollbackPromptBody)
  rollbackPrompt(@Param("name") name: string, @Body() body: any) {
    return run(() => ai().prompts.rollback(name, body.version))
  }

  @Post("/prompts/lint")
  @Authenticate("jwt")
  @Input(LintPromptBody)
  lintPrompt(@Body() body: any) {
    return run(() => ai().prompts.lint({...body, messages: body.messages}))
  }

  @Get("/evals")
  @Authenticate("jwt")
  @Output(View)
  evals(@Query("limit") limit?: string) {
    return run(() => ai().evals.listRuns(limit ? Number(limit) : 50))
  }

  @Post("/evals/datasets")
  @Authenticate("jwt")
  @Input(DatasetBody)
  @Output(View)
  createDataset(@Body() body: any) {
    return run(() => ai().evals.createDataset(body))
  }

  @Post("/evals/run")
  @Authenticate("jwt")
  @Input(EvalBody)
  @Output(View)
  runEval(@Body() body: any, @Req() req: any) {
    return run(() => ai().evals.run(body.dataset, {...body, tenantId: requestContext(req).tenantId}))
  }

  @Get("/experiments")
  @Authenticate("jwt")
  @Output(View)
  experiments() {
    return run(() => ai().experiments.list())
  }

  @Post("/experiments")
  @Authenticate("jwt")
  @Input(ExperimentBody)
  @Output(View)
  createExperiment(@Body() body: any) {
    return run(() => ai().experiments.create(body))
  }

  @Post("/experiments/:name/start")
  @Authenticate("jwt")
  startExperiment(@Param("name") name: string) {
    return run(() => ai().experiments.start(name))
  }

  @Post("/experiments/:name/stop")
  @Authenticate("jwt")
  @Input(ExperimentStopBody)
  stopExperiment(@Param("name") name: string, @Body() body: any) {
    return run(() => ai().experiments.stop(name, body.reason))
  }

  @Get("/batches")
  @Authenticate("jwt")
  @Output(View)
  batches() {
    return run(() => ai().batches.list())
  }

  @Post("/batches")
  @Authenticate("jwt")
  @Input(BatchBody)
  @Output(View)
  submitBatch(@Body() body: any, @Req() req: any) {
    return run(() => ai().batches.submit({...body, context: requestContext(req)}))
  }

  @Post("/batches/:id/process")
  @Authenticate("jwt")
  processBatch(@Param("id") id: string) {
    return run(() => ai().batches.process(id))
  }

  @Post("/batches/:id/cancel")
  @Authenticate("jwt")
  cancelBatch(@Param("id") id: string) {
    return run(() => ai().batches.cancel(id))
  }

  @Get("/policies")
  @Authenticate("jwt")
  @Output(View)
  policies() {
    return run(async () => ({
      routing: await ai().adapter.routePolicies.findMany(),
      guardrails: await ai().adapter.guardrailPolicies.findMany(),
      killSwitches: await ai().adapter.killSwitches.findMany(),
    }))
  }

  @Post("/policies/kill-switch")
  @Authenticate("jwt")
  @Input(KillSwitchBody)
  @Output(View)
  activateKillSwitch(@Body() body: any, @Req() req: any) {
    return run(() => ai().governance.activateKillSwitch({...body, actorId: requestContext(req).principalId ?? undefined}))
  }

  @Delete("/policies/kill-switch/:id")
  @Authenticate("jwt")
  deactivateKillSwitch(@Param("id") id: string, @Req() req: any) {
    return run(() => ai().governance.deactivateKillSwitch(id, requestContext(req).principalId ?? undefined))
  }

  @Get("/audit")
  @Authenticate("jwt")
  @Output(View)
  audit(@Query("limit") limit?: string) {
    return run(() => ai().governance.listAudit(limit ? Number(limit) : 100))
  }

  @Post("/feedback")
  @Authenticate("jwt")
  @Input(FeedbackBody)
  @Output(View)
  feedback(@Body() body: any, @Req() req: any) {
    return run(() => ai().evals.recordFeedback({...body, tenantId: requestContext(req).tenantId ?? undefined}))
  }
}
