import "reflect-metadata"
import {Arg, GqlContext, GqlCurrentUser, Mutation, Query, Resolver} from "raiton/graphql"
import {Authenticate} from "raiton/auth"
import {t} from "raiton/contracts"
import type {AuthPrincipal} from "raiton/types"
import {AiRuntime} from "../kernel.ts"
import {requestContext} from "../http/helpers.ts"

function ai() {
  return AiRuntime.require()
}

/** Optional GraphQL surface delegating to the same gateway and guards as REST. */
@Resolver("AiQuery")
@Authenticate("jwt")
export class AiGraphQLResolver {
  @Query("models", {result: t.array(t.any())})
  models(@Arg("provider", t.optional(t.string())) provider?: string) {
    return ai().catalog.list({provider})
  }

  @Query("usage", {result: t.any()})
  usage(@GqlCurrentUser() principal: AuthPrincipal | null) {
    return ai().usage.summary(principal?.attributes?.tenantId as string | undefined)
  }

  @Query("routeExplain", {result: t.any()})
  routeExplain(
    @Arg("capability", t.optional(t.string())) capability?: string,
    @Arg("model", t.optional(t.string())) model?: string,
    @GqlContext() context?: any,
  ) {
    return ai().gateway.explain({capability: (capability ?? "chat") as any, model}, requestContext(context))
  }

  @Query("prompts", {result: t.array(t.any())})
  prompts(@Arg("name", t.optional(t.string())) name?: string) {
    return ai().prompts.list(name)
  }

  @Mutation("chat", {result: t.any()})
  chat(
    @Arg("prompt", t.string()) prompt: string,
    @Arg("model", t.optional(t.string())) model?: string,
    @GqlContext() context?: any,
  ) {
    return ai().gateway.chat({prompt, model}, requestContext(context))
  }

  @Mutation("embed", {result: t.any()})
  embed(
    @Arg("input", t.any()) input: string | string[],
    @Arg("model", t.optional(t.string())) model?: string,
    @GqlContext() context?: any,
  ) {
    return ai().gateway.embed({input, model}, requestContext(context))
  }
}
