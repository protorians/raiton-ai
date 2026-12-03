import type {StreamEvent} from "../types.ts"

const encoder = new TextEncoder()

/** Serialise one typed gateway event using the SSE `id`/`event`/`data` fields. */
export function formatSseEvent(event: StreamEvent): string {
  return `id: ${event.id}\nevent: ${event.type}\ndata: ${JSON.stringify(event.data ?? {})}\n\n`
}

export interface SseOptions {
  requestId?: string
  onCancel?: () => void | Promise<void>
}

/**
 * Stream an async iterable of typed events as a real `text/event-stream`
 * response. Cancelling the HTTP stream aborts the provider through `onCancel`.
 */
export function sseResponse(events: AsyncIterable<StreamEvent>, options: SseOptions = {}): Response {
  let closed = false
  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      try {
        for await (const event of events) {
          if (closed) return
          controller.enqueue(encoder.encode(formatSseEvent(event)))
        }
      } catch (error: any) {
        if (!closed) {
          const event: StreamEvent = {
            id: "error",
            type: "error",
            data: {code: String(error?.code ?? "AI-9101_STREAM_DISCONNECTED"), message: String(error?.message ?? error)},
          }
          controller.enqueue(encoder.encode(formatSseEvent(event)))
        }
      } finally {
        if (!closed) {
          closed = true
          controller.close()
        }
      }
    },
    async cancel() {
      closed = true
      await options.onCancel?.()
    },
  })

  return new Response(stream, {
    status: 200,
    headers: {
      "content-type": "text/event-stream; charset=utf-8",
      "cache-control": "no-cache, no-transform",
      connection: "keep-alive",
      "x-accel-buffering": "no",
      ...(options.requestId ? {"x-request-id": options.requestId} : {}),
    },
  })
}

export function sseFromEvents(events: StreamEvent[], options: SseOptions = {}): Response {
  return sseResponse((async function* () {
    for (const event of events) yield event
  })(), options)
}
