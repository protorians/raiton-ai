import {Authenticate, CurrentUser, Public} from "raiton/auth"
import {Body, Controllable, Get, HealthCheck, Param, Post, Query, Req} from "raiton/framework"
import {Input, Output} from "raiton/contracts"
import type {AuthPrincipal} from "raiton/types"
import {AiRuntime} from "../kernel.ts"
import {requestContext, run} from "../http/helpers.ts"
import {aiHealth} from "../plugin.ts"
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

function ai() {
  return AiRuntime.require()
}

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
    return run(() => ai().gateway.chat(body, requestContext(req)))
  }

  @Post("/chat/stream")
  @Authenticate("jwt")
  @Input(ChatBody)
  @Output(View)
  async stream(@Body() body: any, @Req() req: any) {
    return run(async () => {
      const stream = await ai().gateway.chatStream(body, requestContext(req))
      const events = []
      for await (const event of stream.events) events.push(event)
      return {sessionId: stream.sessionId, requestId: stream.requestId, route: stream.route, events}
    })
  }

  @Get("/stream/:id")
  @Authenticate("jwt")
  @Output(View)
  replay(@Param("id") id: string, @Query("lastEventId") lastEventId?: string) {
    return run(async () => ({
      session: await ai().streams.session(id),
      events: await ai().streams.replay(id, lastEventId === undefined ? -1 : Number(lastEventId)),
    }))
  }

  @Post("/stream/:id/cancel")
  @Authenticate("jwt")
  cancel(@Param("id") id: string) {
    return run(async () => ai().streams.cancel(id))
  }

  @Post("/embed")
  @Authenticate("jwt")
  @Input(EmbedBody)
  @Output(View)
  embed(@Body() body: any, @Req() req: any) {
    return run(() => ai().gateway.embed(body, requestContext(req)))
  }

  @Post("/rerank")
  @Authenticate("jwt")
  @Input(RerankBody)
  @Output(View)
  rerank(@Body() body: any, @Req() req: any) {
    return run(() => ai().gateway.rerank(body, requestContext(req)))
  }

  @Post("/image")
  @Authenticate("jwt")
  @Input(ImageBody)
  @Output(View)
  image(@Body() body: any, @Req() req: any) {
    return run(() => ai().gateway.image(body, requestContext(req)))
  }

  @Post("/transcribe")
  @Authenticate("jwt")
  @Input(TranscribeBody)
  @Output(View)
  transcribe(@Body() body: any, @Req() req: any) {
    return run(() => ai().gateway.transcribe(body, requestContext(req)))
  }

  @Post("/speech")
  @Authenticate("jwt")
  @Input(SpeechBody)
  @Output(View)
  speech(@Body() body: any, @Req() req: any) {
    return run(() => ai().gateway.speak(body, requestContext(req)))
  }

  @Post("/moderate")
  @Authenticate("jwt")
  @Input(ModerateBody)
  @Output(View)
  moderate(@Body() body: any, @Req() req: any) {
    return run(() => ai().gateway.moderate(body, requestContext(req)))
  }

  @Get("/models")
  @Authenticate("jwt")
  @Output(View)
  models(@Query("provider") provider?: string, @Query("capability") capability?: string) {
    return run(() => ai().catalog.list({provider, capability: capability as any}))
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
    return run(() => ai().gateway.explain({capability: (capability ?? "chat") as any, provider, model, prompt}, requestContext(req)))
  }
}

@Controllable("/v1")
export class CompatController {
  @Post("/chat/completions")
  @Authenticate("jwt")
  @Output(View)
  chat(@Body() body: any, @Req() req: any) {
    return run(() => ai().compat.chatCompletions(body, requestContext(req)))
  }

  @Post("/embeddings")
  @Authenticate("jwt")
  @Output(View)
  embeddings(@Body() body: any, @Req() req: any) {
    return run(() => ai().compat.embeddings(body, requestContext(req)))
  }

  @Get("/models")
  @Authenticate("jwt")
  @Output(View)
  models() {
    return run(() => ai().compat.models())
  }
}
