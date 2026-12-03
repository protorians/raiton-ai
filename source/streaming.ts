import type {AiAdapter, AiContext, AiModuleConfig, StreamEvent, StreamSession } from "./types.ts"
import {AiError, AI_ERRORS} from "./errors.ts"
import {isAiError} from "./errors.ts"

/**
 * Assemble provider tool-call deltas into complete calls. Fragments are merged
 * by call id and arguments are parsed only at the end; invalid JSON stays a
 * string so the tool validator can reject it with a stable code.
 */
export function assembleToolCallDeltas(events: StreamEvent[]): Array<{id: string; name: string; arguments: Record<string, unknown> | string}> {
  const calls = new Map<string, {id: string; name: string; raw: string}>()
  let anonymous = 0
  for (const event of events) {
    if (event.type !== "tool_call_delta") continue
    const call = (event.data as any).toolCall ?? {}
    const id = call.id ?? `anonymous-${anonymous++}`
    const current = calls.get(id) ?? {id, name: "", raw: ""}
    if (call.name) current.name += String(call.name)
    if (call.arguments !== undefined) {
      current.raw += typeof call.arguments === "string" ? call.arguments : JSON.stringify(call.arguments)
    }
    calls.set(id, current)
  }
  return [...calls.values()].map(call => {
    try {
      return {id: call.id, name: call.name, arguments: call.raw ? JSON.parse(call.raw) : {}}
    } catch {
      return {id: call.id, name: call.name, arguments: call.raw}
    }
  })
}

export class StreamManager {
  private readonly cancellations = new Map<string, AbortController>()

  constructor(
    private readonly adapter: AiAdapter,
    private readonly config: AiModuleConfig,
  ) {}

  /** Register the provider cancellation channel for a live session. */
  register(sessionId: string, controller: AbortController): void {
    this.cancellations.set(sessionId, controller)
  }

  async open(requestId: string, ctx: AiContext = {}): Promise<StreamSession> {
    return this.adapter.streamSessions.create({
      requestId,
      tenantId: ctx.tenantId ?? null,
      state: "open",
      lastEventId: -1,
      buffer: [],
      expiresAt: new Date(Date.now() + this.config.streaming.resumeWindowSeconds * 1000).toISOString(),
      cancelledAt: null,
      partial: false,
    })
  }

  async append(sessionId: string, event: Omit<StreamEvent, "id">): Promise<StreamEvent> {
    const session = await this.requireSession(sessionId)
    if (session.state !== "open") {
      throw new AiError(session.state === "cancelled" ? AI_ERRORS.STREAM_CANCELLED : AI_ERRORS.STREAM_DISCONNECTED, {sessionId})
    }
    const eventId = session.lastEventId + 1
    const full: StreamEvent = {id: String(eventId), ...event}
    const buffer = [...session.buffer, full]
    if (buffer.length > this.config.streaming.maxBufferEvents) {
      throw new AiError(AI_ERRORS.STREAM_BACKPRESSURE, {sessionId, max: this.config.streaming.maxBufferEvents})
    }
    await this.adapter.streamSessions.update(sessionId, {lastEventId: eventId, buffer})
    return full
  }

  async close(sessionId: string, state: StreamSession["state"] = "closed"): Promise<StreamSession> {
    const session = await this.requireSession(sessionId)
    const partial = state !== "closed" || session.buffer.some(event => event.type === "error")
    return (await this.adapter.streamSessions.update(sessionId, {state, partial}))!
  }

  async cancel(sessionId: string): Promise<StreamSession> {
    const session = await this.requireSession(sessionId)
    this.cancellations.get(sessionId)?.abort()
    this.cancellations.delete(sessionId)
    return (await this.adapter.streamSessions.update(sessionId, {
      state: "cancelled",
      cancelledAt: new Date().toISOString(),
      partial: true,
    }))!
  }

  async replay(sessionId: string, lastEventId = -1): Promise<StreamEvent[]> {
    const session = await this.requireSession(sessionId)
    return session.buffer.filter(event => Number(event.id) > lastEventId)
  }

  async heartbeat(sessionId: string): Promise<StreamEvent> {
    return this.append(sessionId, {type: "heartbeat", data: {at: new Date().toISOString()}})
  }

  /** Wrap a provider stream into a persisted, replayable gateway session. */
  async *run(sessionId: string, source: AsyncIterable<StreamEvent>): AsyncGenerator<StreamEvent> {
    try {
      for await (const event of source) {
        if (event.type === "end") {
          yield await this.append(sessionId, event)
          await this.close(sessionId, "closed")
          return
        }
        if (event.type === "error") {
          yield await this.append(sessionId, event)
          await this.close(sessionId, "failed")
          return
        }
        yield await this.append(sessionId, event)
      }
      await this.close(sessionId, "closed")
    } catch (error) {
      const aiError = isAiError(error) ? error : new AiError(AI_ERRORS.STREAM_DISCONNECTED, {message: String((error as any)?.message ?? error)})
      if (aiError.code === AI_ERRORS.STREAM_CANCELLED.code) {
        await this.close(sessionId, "cancelled")
        return
      }
      const event = await this.append(sessionId, {type: "error", data: {code: aiError.code, message: aiError.message}}).catch(() => null)
      if (event) yield event
      await this.close(sessionId, "failed")
      throw aiError
    } finally {
      this.cancellations.delete(sessionId)
    }
  }

  async session(sessionId: string): Promise<StreamSession> {
    return this.requireSession(sessionId)
  }

  private async requireSession(sessionId: string): Promise<StreamSession> {
    const session = await this.adapter.streamSessions.findById(sessionId)
    if (!session) throw new AiError(AI_ERRORS.STREAM_DISCONNECTED, {sessionId, reason: "unknown-session"})
    return session
  }
}
