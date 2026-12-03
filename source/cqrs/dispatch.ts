import {CommandBus, QueryBus} from "raiton/core"
import "./handlers.ts"
import {AiRuntime} from "../kernel.ts"
import {assertContractCapability} from "../capabilities.ts"
import {assertContractScopes} from "../scopes.ts"
import type {AiContext} from "../types.ts"

type ContractReference = {name: string; version?: number}

const CONTEXT_FIELDS = [
  "tenantId",
  "principalId",
  "organizationId",
  "keyId",
  "correlationId",
  "idempotencyKey",
  "locale",
  "scopes",
] as const

/**
 * Server-side context always wins over a body value. This is the single point
 * where REST, GraphQL, CLI and MCP converge on the same CQRS handler and where
 * capability gating and scope enforcement happen exactly once.
 */
function mergeContext(payload: Record<string, any>, ctx: AiContext): Record<string, any> {
  const merged: Record<string, any> = {...payload}
  for (const field of CONTEXT_FIELDS) {
    const value = (ctx as any)[field]
    if (value !== undefined && value !== null) merged[field] = value
  }
  return merged
}

function assertGate(contract: ContractReference, ctx: AiContext, surface: string): void {
  const kernel = AiRuntime.require()
  assertContractCapability(kernel.config, contract.name, surface as any)
  assertContractScopes(ctx, contract.name, surface)
}

export async function dispatchCommand<T = any>(
  contract: ContractReference,
  payload: Record<string, any> = {},
  ctx: AiContext = {},
): Promise<T> {
  assertGate(contract, ctx, "cqrs")
  return CommandBus.current.execute<T>(contract as any, mergeContext(payload, ctx), {
    correlationId: ctx.correlationId ?? undefined,
    idempotencyKey: ctx.idempotencyKey ?? undefined,
  })
}

export async function dispatchQuery<T = any>(
  contract: ContractReference,
  payload: Record<string, any> = {},
  ctx: AiContext = {},
): Promise<T> {
  assertGate(contract, ctx, "cqrs")
  return QueryBus.current.execute<T>(contract as any, mergeContext(payload, ctx), {
    correlationId: ctx.correlationId ?? undefined,
  })
}

/** Utility used by GraphQL and controllers to keep scopes/tenant server-side. */
export function contextPayload(ctx: AiContext): Record<string, any> {
  return mergeContext({}, ctx)
}
