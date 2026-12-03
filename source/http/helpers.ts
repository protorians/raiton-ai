import {isAiError, AiError, AI_ERRORS} from "../errors.ts"
import type {AiContext} from "../types.ts"
import {aiHttpError} from "./errors.ts"

export async function run<T>(work: () => Promise<T> | T): Promise<T> {
  try {
    return await work()
  } catch (error) {
    if (isAiError(error)) {
      // Surface the stable HTTP status instead of returning a 200 envelope.
      throw aiHttpError(error.code, error.status, error.message, {
        retryable: error.retryable,
        remediation: error.remediation,
        docsUrl: error.docsUrl,
        ...(error.details ? {details: error.details} : {}),
      })
    }
    throw error
  }
}

function header(context: any, name: string): string | undefined {
  const headers = context?.req?.headers
  if (!headers) return undefined
  if (typeof headers.get === "function") return headers.get(name) ?? undefined
  return headers[name] ?? headers[name.toLowerCase()] ?? undefined
}

/** Tenant is resolved from the authenticated principal, never from the body. */
export function requestContext(context: any): AiContext {
  const principal = context?.state?.authResult?.principal
    ?? context?.state?.auth?.result?.principal
    ?? context?.state?.principal
    ?? null
  const tenantId = principal?.attributes?.tenantId
    ?? principal?.attributes?.organizationId
    ?? context?.state?.tenantId
    ?? null
  const rawScopes = principal?.scopes
    ?? principal?.attributes?.scopes
    ?? context?.state?.scopes
    ?? []
  const scopes = Array.isArray(rawScopes)
    ? rawScopes.map(String)
    : String(rawScopes).split(/[\s,]+/).filter(Boolean)
  return {
    tenantId,
    principalId: principal?.id ?? null,
    organizationId: principal?.attributes?.organizationId ?? tenantId,
    keyId: principal?.apiKeyId ?? null,
    scopes,
    correlationId: context?.state?.requestId,
    requestId: context?.state?.requestId,
    idempotencyKey: header(context, "idempotency-key"),
  }
}

export function unauthorized(): never {
  throw aiHttpError(
    AI_ERRORS.TENANT_INVALID.code,
    AI_ERRORS.TENANT_INVALID.status,
    AI_ERRORS.TENANT_INVALID.message,
    {retryable: false},
  )
}

export {AiError}
