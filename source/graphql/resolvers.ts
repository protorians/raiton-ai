import "reflect-metadata"
import {Arg, GqlContext, Mutation, Query, Resolver} from "raiton/graphql"
import {Authenticate} from "raiton/auth"
import {t} from "raiton/contracts"
import {Hookable} from "raiton/framework"
import {requestContext} from "../http/helpers.ts"
import * as C from "../cqrs/contracts.ts"
import {dispatchCommand, dispatchQuery} from "../cqrs/dispatch.ts"

/** Optional GraphQL surface delegating to the same CQRS handlers as REST. */
@Hookable()
@Resolver("AiQuery")
@Authenticate("jwt")
export class AiGraphQLResolver {
  @Query("models", {result: t.array(t.any())})
  models(
    @Arg("provider", t.optional(t.string())) provider?: string,
    @GqlContext() context?: any,
  ) {
    return dispatchQuery(C.ListModelsQuery, {provider}, requestContext(context))
  }

  @Query("usage", {result: t.any()})
  usage(@GqlContext() context?: any) {
    return dispatchQuery(C.UsageSummaryQuery, {}, requestContext(context))
  }

  @Query("routeExplain", {result: t.any()})
  routeExplain(
    @Arg("capability", t.optional(t.string())) capability?: string,
    @Arg("model", t.optional(t.string())) model?: string,
    @GqlContext() context?: any,
  ) {
    return dispatchCommand(C.RouteExplainCommand, {
      capability: capability ?? "chat",
      model,
    }, requestContext(context))
  }

  @Query("prompts", {result: t.array(t.any())})
  prompts(
    @Arg("name", t.optional(t.string())) name?: string,
    @GqlContext() context?: any,
  ) {
    return dispatchQuery(C.ListPromptsQuery, {name}, requestContext(context))
  }

  @Mutation("chat", {result: t.any()})
  chat(
    @Arg("prompt", t.string()) prompt: string,
    @Arg("model", t.optional(t.string())) model?: string,
    @GqlContext() context?: any,
  ) {
    return dispatchCommand(C.ChatCommand, {prompt, model}, requestContext(context))
  }

  @Mutation("embed", {result: t.any()})
  embed(
    @Arg("input", t.any()) input: string | string[],
    @Arg("model", t.optional(t.string())) model?: string,
    @GqlContext() context?: any,
  ) {
    return dispatchCommand(C.EmbedCommand, {input, model}, requestContext(context))
  }
}
