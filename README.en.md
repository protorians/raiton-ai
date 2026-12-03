# `@raiton/ai` — AI gateway

> Provider-agnostic gateway with versioned prompts, tools, cost, guardrails, cache and evaluations for Raiton.

**English** | [Français](./README.fr.md)

## Start without a key

```bash
bun add @raiton/ai
bunx raiton ai init --preset fake
bunx raiton ai doctor
bunx raiton ai chat "Summarize this text in one sentence." --provider fake --explain
bunx raiton ai embed "hello" --provider fake
bunx raiton ai eval --dataset ./ai/evals/demo.jsonl --provider fake
```

`init` writes `raiton-ai.config.json`, `raiton.config.ts`, `main.console.ts`, a plugin, a typed prompt sample, a JSONL dataset, a migration plan and a persistence manifest. No secret and no network are needed with the `fake` preset.

## Implemented capabilities

| Capability | Implementation |
|---|---|
| `providers` | `ProviderAdapter` contract, deterministic `FakeProvider`, HTTP adapters for OpenAI, Anthropic, Google, Mistral, Azure, Bedrock, Ollama and compatible endpoints. |
| `models` | Signed catalog, aliases (`fast`, `cheap`, `smart`, `local`, `eu`), prices, windows, retirement and `PriceBook`. |
| `routing` | Versioned policies, scored candidates, constraints (tools, schema, context, residency, cost), fallback, degradation and persisted `RouteDecision`. |
| `streaming` | Replayable `StreamSession`, typed events, `Last-Event-ID` resume, cancellation, backpressure and partial cost. |
| `prompts` | Immutable versions, typed variables, partials, locales, stable A/B, HMAC signature, review, lint, diff, rollback and deprecation. |
| `tools` | `ToolDefinition`, strict JSON Schema validation, normalised parallel calls; the gateway never executes tools. |
| `guardrails` | PII (masking/reversible tokenisation), direct and indirect injection, moderation, output schema, fail-closed and streaming window. |
| `usage` | Append-only registry, `PriceBook`, atomic reservations, quotas, settlement, refund, reconciliation, export and forecast. |
| `cache` | Opt-in exact and semantic cache, canonical multi-dimensional key, tenant isolation, integrity, single-flight, invalidation and DSR purge. |
| `evals` | Versioned datasets, deterministic scorers, calibrated judge, bootstrap intervals, quarantine, CI gate and feedback. |
| `experiments` | A/B, canary and shadow, stable assignment, exposure and automatic stop. |
| `multimodal` | Image, vision, transcription, speech and explicit refusal of unsupported modalities. |
| `batches` | Idempotent batches, manifest, partial failures, resume, cancellation, expiration and export. |
| `governance` | Residency, allowlist, SSRF, BYOK, kill switch, audit, retention and DSR. |
| `compat` | `/v1/chat/completions`, `/v1/embeddings`, `/v1/models` with the same guards. |
| `prompt-ops`, `cost-ops` | Lint/diff/playground and forecast/export/chargeback. |

## Surfaces

- **REST**: `GatewayController` and `AiAdminController`; `POST /ai/chat/stream` returns real `text/event-stream` SSE with replay and provider-aware cancellation.
- **GraphQL**: optional resolver delegating to the same CQRS handlers and guards.
- **MCP**: a runtime server (`AiMcpServer`) registers `ai.chat`, `ai.embed`, `ai.rerank`, `ai.image`, `ai.transcribe`, `ai.speech`, `ai.models`, `ai.cost`, `ai.prompt` and `ai.route.explain` with scopes, resources and prompts.
- **CLI**: `raiton ai init`, `doctor`, `generate`, `providers`, `models`, `prices`, `chat`, `embed`, `rerank`, `transcribe`, `speak`, `image`, `cost`, `usage`, `eval`, `experiment`, `batch`, `prompt`, `cache`, `route`, `policy`, `compat`, `playground`, `add`, `remove`, `capabilities`, `upgrade`.
- **OpenAI-compatible**: `CompatController` (`/v1/*`).

All external surfaces converge on the same CQRS handlers. Disabled capabilities are dismantled at the edge (`AI-1009_CAPABILITY_DISABLED`), external principals must carry scopes (`SCOPE_DENIED`), and the data path publishes typed events, OTel spans and Prometheus metrics.

## Security

- The tenant is always resolved server-side, never from the request body.
- No secret appears in errors, events, logs or snapshots.
- Private, loopback and link-local URLs are blocked by default (SSRF).
- Security guardrails are fail-closed; non-critical fail-open is explicit and audited.
- The cache key includes tenant, principal, model, prompt version, policy, tools and locale.
- Every public error carries a stable code, HTTP status, retryable flag, remediation and docs anchor.

## Tests

```bash
bun test tests
bun run typecheck
```

The suite covers the golden path, fake and HTTP providers, routing, fallback, multi-tenant cache, prompts, tools, guardrails, usage, quotas, evals, experiments, batches, OpenAI compatibility, persistence, CLI, security and exports.

## Documentation

- [Catalogue d'erreurs FR](./docs/errors.fr.md)
- [Error catalogue EN](./docs/errors.md)
- [Agent guide](./AGENTS.md)
- [`llms.txt`](./llms.txt)

## License

MIT.
