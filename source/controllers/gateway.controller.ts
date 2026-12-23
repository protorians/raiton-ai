import {Authenticate, Public} from "raiton/auth"
import {Body, Controllable, Get, HealthCheck, Hookable, Param, Post, Query, Req} from "raiton/framework"
import {Input, Output} from "raiton/contracts"
import {requestContext, run} from "../http/helpers.ts"
import {sseFromEvents, sseResponse} from "../http/sse.ts"
import {aiHealth} from "../plugin.ts"
import * as C from "../cqrs/contracts.ts"
import {dispatchCommand, dispatchQuery} from "../cqrs/dispatch.ts"
import {
  ChatBody,
  EmbedBody,
  ImageBody,
  ModerateBody,
  RerankBody,
  SpeechBody,
  TranscribeBody,
  View,
} from "../http/contracts.ts"

function header(context: any, name: string): string {
  const value = context?.req?.headers?.get?.(name) ?? context?.req?.headers?.[name] ?? context?.headers?.[name]
  return String(value ?? "").toLowerCase()
}

function wantsJson(context: any, format?: string): boolean {
  if (format === "json") return true
  if (format === "sse") return false
  const accept = header(context, "accept")
  return accept.includes("application/json") && !accept.includes("text/event-stream")
}

function wantsSse(context: any): boolean {
  return header(context, "accept").includes("text/event-stream")
}

@Hookable()
@Controllable("/ai")
export class GatewayController {
  @Get("/health")
  @Public()
  @HealthCheck({summary: "Santé de @raiton/ai"})
  @Output(View)
  health() {
    return run(async () => aiHealth())
  }

  @Post("/chat")
  @Authenticate("jwt")
  @Input(ChatBody)
  @Output(View)
  chat(@Body() body: any, @Req() req: any) {
    return run(() => dispatchCommand(C.ChatCommand, body, requestContext(req)))
  }

  @Post("/chat/stream")
  @Authenticate("jwt")
  @Input(ChatBody)
  @Output(View)
  async stream(
    @Body() body: any,
    @Req() req: any,
    @Query("format") format?: string,
  ) {
    return run(async () => {
      const stream = await dispatchCommand<any>(C.ChatStreamCommand, body, requestContext(req))
      if (wantsJson(req, format)) {
        const events = []
        for await (const event of stream.events) events.push(event)
        return {sessionId: stream.sessionId, requestId: stream.requestId, route: stream.route, events}
      }
      return sseResponse(stream.events, {
        requestId: stream.requestId,
        onCancel: async () => {
          await dispatchCommand(C.StreamCancelCommand, {sessionId: stream.sessionId}, requestContext(req))
        },
      })
    })
  }

  @Get("/stream/:id")
  @Authenticate("jwt")
  @Output(View)
  replay(
    @Param("id") id: string,
    @Query("lastEventId") lastEventId?: string,
    @Req() req?: any,
  ) {
    return run(async () => {
      const result = await dispatchQuery<any>(C.StreamReplayQuery, {
        sessionId: id,
        lastEventId: lastEventId === undefined ? -1 : Number(lastEventId),
      }, requestContext(req))
      if (wantsSse(req)) return sseFromEvents(result.events)
      return result
    })
  }

  @Post("/stream/:id/cancel")
  @Authenticate("jwt")
  cancel(@Param("id") id: string, @Req() req: any) {
    return run(() => dispatchCommand(C.StreamCancelCommand, {sessionId: id}, requestContext(req)))
  }

  @Post("/embed")
  @Authenticate("jwt")
  @Input(EmbedBody)
  @Output(View)
  embed(@Body() body: any, @Req() req: any) {
    return run(() => dispatchCommand(C.EmbedCommand, body, requestContext(req)))
  }

  @Post("/rerank")
  @Authenticate("jwt")
  @Input(RerankBody)
  @Output(View)
  rerank(@Body() body: any, @Req() req: any) {
    return run(() => dispatchCommand(C.RerankCommand, body, requestContext(req)))
  }

  @Post("/image")
  @Authenticate("jwt")
  @Input(ImageBody)
  @Output(View)
  image(@Body() body: any, @Req() req: any) {
    return run(() => dispatchCommand(C.ImageCommand, body, requestContext(req)))
  }

  @Post("/transcribe")
  @Authenticate("jwt")
  @Input(TranscribeBody)
  @Output(View)
  transcribe(@Body() body: any, @Req() req: any) {
    return run(() => dispatchCommand(C.TranscribeCommand, body, requestContext(req)))
  }

  @Post("/speech")
  @Authenticate("jwt")
  @Input(SpeechBody)
  @Output(View)
  speech(@Body() body: any, @Req() req: any) {
    return run(() => dispatchCommand(C.SpeechCommand, body, requestContext(req)))
  }

  @Post("/moderate")
  @Authenticate("jwt")
  @Input(ModerateBody)
  @Output(View)
  moderate(@Body() body: any, @Req() req: any) {
    return run(() => dispatchCommand(C.ModerateCommand, body, requestContext(req)))
  }

  @Get("/models")
  @Authenticate("jwt")
  @Output(View)
  models(@Query("provider") provider?: string, @Query("capability") capability?: string, @Req() req?: any) {
    return run(() => dispatchQuery(C.ListModelsQuery, {provider, capability}, requestContext(req)))
  }

  @Get("/route/explain")
  @Authenticate("jwt")
  @Output(View)
  explain(
    @Query("capability") capability?: string,
    @Query("provider") provider?: string,
    @Query("model") model?: string,
    @Query("prompt") prompt?: string,
    @Req() req?: any,
  ) {
    return run(() => dispatchCommand(
      C.RouteExplainCommand,
      {capability: capability ?? "chat", provider, model, prompt},
      requestContext(req),
    ))
  }
}

@Hookable()
@Controllable("/v1")
export class CompatController {
  @Post("/chat/completions")
  @Authenticate("jwt")
  @Output(View)
  chat(@Body() body: any, @Req() req: any) {
    return run(() => dispatchCommand(C.CompatChatCommand, {body}, requestContext(req)))
  }

  @Post("/embeddings")
  @Authenticate("jwt")
  @Output(View)
  embeddings(@Body() body: any, @Req() req: any) {
    return run(() => dispatchCommand(C.CompatEmbeddingsCommand, {body}, requestContext(req)))
  }

  @Get("/models")
  @Authenticate("jwt")
  @Output(View)
  models(@Req() req: any) {
    return run(() => dispatchQuery(C.CompatModelsQuery, {}, requestContext(req)))
  }
}
