import {ThrowableResponse} from "raiton/framework"

export interface AiHttpPayload {
  error: true
  code: string
  status: number
  statusCode: number
  message: string
  retryable: boolean
  remediation?: string
  docsUrl?: string
  details?: Record<string, unknown>
}

export class AiHttpError extends ThrowableResponse {
  constructor(public readonly payload: AiHttpPayload) {
    super(payload as any, payload.status as any)
  }

  render(): any {
    return this.payload
  }
}

export function aiHttpError(code: string, status: number, message: string, extra: Partial<AiHttpPayload> = {}): AiHttpError {
  return new AiHttpError({
    error: true,
    code,
    status,
    statusCode: status,
    message,
    retryable: false,
    ...extra,
  })
}
