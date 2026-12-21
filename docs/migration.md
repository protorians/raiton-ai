**English** | [Français](./migration.fr.md)

# Migration guide — replacing a provider SDK with `@raiton/ai`

This guide maps the common SDK calls to the gateway contract. The goal is to
remove provider-specific code from application services while keeping routing,
cost, guardrails, idempotency and tenant isolation.

## 1. Before / after

### OpenAI SDK

```ts
// before
import OpenAI from "openai"
const client = new OpenAI({apiKey: process.env.OPENAI_API_KEY})
const completion = await client.chat.completions.create({
  model: "gpt-4o-mini",
  messages: [{role: "user", content: "Bonjour"}],
})
```

```ts
// after
import {AiRuntime} from "@raiton/ai"

const ai = AiRuntime.require()
const result = await ai.gateway.chat(
  {prompt: "Bonjour", model: "gpt-4o-mini"},
  {tenantId, principalId, idempotencyKey},
)
console.log(result.content, result.cost, result.route?.reason)
```

### Anthropic SDK

```ts
// before
const message = await anthropic.messages.create({
  model: "claude-3-5-sonnet-20241022",
  max_tokens: 1024,
  messages: [{role: "user", content: "Bonjour"}],
})
```

```ts
// after
const result = await ai.gateway.chat({
  prompt: "Bonjour",
  provider: "anthropic",
  model: "claude-3-5-sonnet",
  maxTokens: 1024,
})
```

The provider is selected by routing policy. Pass `provider` only when the call
is intentionally pinned; otherwise the router applies cost/latency/quality,
residency and fallback constraints.

### Raw HTTP

Replace the `fetch` call with `ai.gateway.chat`, `ai.gateway.embed` or
`ai.gateway.rerank`. The gateway owns authentication, timeouts, retries,
`Retry-After`, circuit breaking, usage and cost attribution.

## 2. Field mapping

| SDK field | Gateway field |
|---|---|
| `model` | `model` (name or alias: `fast`, `cheap`, `smart`, `local`, `eu`) |
| `messages` | `messages` or `prompt` |
| `temperature`, `max_tokens`, `top_p`, `stop`, `seed` | same names (`maxTokens`, `topP`) |
| `tools`, `tool_choice` | `tools`, `toolChoice` |
| `response_format` | `responseSchema` |
| `stream: true` | `ai.gateway.chatStream` |
| `user` | `principalId` in `AiContext` |
| `metadata` | `correlationId` / events |

Provider usage is authoritative for billing. Local token estimates are labelled
and only used for routing, reservations and pre-flight checks.

## 3. Tenant and identity

Never pass a client-supplied tenant. In HTTP handlers, use `requestContext(req)`;
the tenant comes from the authenticated principal. In multi-tenant mode a call
without a resolved tenant is rejected (fail-closed).

```ts
import {requestContext} from "@raiton/ai"

const ctx = requestContext(req) // tenantId, principalId, scopes, idempotencyKey
await ai.gateway.chat(body, ctx)
```

## 4. Idempotency

Billable calls should carry an idempotency key:

```ts
await ai.gateway.chat({prompt, idempotencyKey: "order-42-summary"})
```

- Same key + same payload → same result, billed once.
- Same key + different payload → `AI-6004_IDEMPOTENCY_CONFLICT` (409).
- A failed call releases the key so a retry can proceed.

Set `usage.requireIdempotency: true` to reject calls without a key.

## 5. Errors

Every public error has a stable code, HTTP status, retryable flag, remediation
and docs URL. Do not branch on provider messages; branch on the code.

```ts
import {AiError, isAiError} from "@raiton/ai"

try {
  await ai.gateway.chat(input, ctx)
} catch (error) {
  if (isAiError(error) && error.code === "AI-6001_QUOTA_EXCEEDED") {
    // show quota remediation
  }
}
```

See [`docs/errors.md`](./errors.md) and
[`docs/errors.fr.md`](./errors.fr.md).

## 6. Tools

The gateway returns validated `ToolCall` values and never executes them. The
agent loop belongs to `@raiton/agents`.

```ts
const result = await ai.gateway.chat({
  prompt: "Météo à Paris ?",
  tools: [{
    name: "lookup_weather",
    description: "Weather lookup",
    inputSchema: {
      type: "object",
      properties: {city: {type: "string"}},
      required: ["city"],
      additionalProperties: false,
    },
    strict: true,
    sideEffect: "read",
    scopes: ["weather:read"],
    timeoutMs: 5_000,
  }],
})
for (const call of result.toolCalls) {
  // execute in @raiton/agents, then return a ToolResult
}
```

## 7. Streaming

```ts
const stream = await ai.gateway.chatStream({prompt: "Bonjour"}, ctx)
for await (const event of stream.events) {
  if (event.type === "delta") process.stdout.write(String(event.data.content))
}
// Replay: ai.streams.replay(stream.sessionId, lastEventId)
// Cancel: ai.streams.cancel(stream.sessionId)
```

## 8. Persistence

- Use the memory adapter for tests and the golden path.
- Generate ORM artifacts with `raiton ai generate --orm prisma` (or
  `drizzle`, `typeorm`, `kysely`, `sequelize`, `generic`).
- The generated `adapter.ts` is a full `AiAdapter`; it accepts a Prisma client,
  a TypeORM data source, a Sequelize instance, or a host object exposing
  `repository(entity)` and `transaction(work)`.
- Migrations are additive. Disabling a capability removes routes and commands,
  but never deletes existing data.

## 9. Configuration

`raiton ai init --preset <fake|openai|anthropic|google|mistral|azure|bedrock|ollama|multi>`
writes `raiton-ai.config.json`, the plugin, the prompt sample, the eval dataset
and the persistence manifest. Secrets are referenced by environment-variable
name, never stored in the file.

Bedrock uses AWS SigV4. Provide `AWS_ACCESS_KEY_ID`, `AWS_SECRET_ACCESS_KEY`
and optionally `AWS_SESSION_TOKEN` (or a `SecretResolver`); the adapter fails
closed when credentials are missing.

## 10. Checklist

- [ ] Remove provider SDK imports from application services.
- [ ] Resolve tenant server-side; reject client tenant fields.
- [ ] Add an idempotency key to every billable call.
- [ ] Map provider-specific parameters to the gateway contract.
- [ ] Replace provider error handling with stable `AI-*` codes.
- [ ] Move tool execution to `@raiton/agents`; keep only `ToolCall` handling in the gateway consumer.
- [ ] Switch streaming to `chatStream` and persist the session id for replay.
- [ ] Generate and apply ORM artifacts.
- [ ] Run `bun test tests` and `bun run typecheck`; then `raiton ai doctor`.
