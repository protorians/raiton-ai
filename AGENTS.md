# AGENTS.md — working on `@raiton/ai`

## Mission

Maintain a provider-agnostic AI gateway for Raiton. The module owns routing,
versioned prompts, tool-call contracts, guardrails, usage/cost, cache, evals,
experiments, multimodal, batches, governance and OpenAI compatibility. It owns
no agent loop.

## Repository map

| Path | Purpose |
|---|---|
| `source/types.ts` | Canonical capabilities, entities, provider and adapter contracts. |
| `source/config.ts` | Defaults, presets, capability resolution, egress safety. |
| `source/errors.ts` | Stable public error catalogue. |
| `source/kernel.ts` | `AiKernel`, seeding, health and `AiRuntime`. |
| `source/gateway.ts` | Chat/embed/rerank/multimodal orchestration. |
| `source/providers/` | Fake and HTTP adapters, registry/retry/circuit. |
| `source/catalog.ts`, `router.ts` | Models, prices, aliases, routing decisions. |
| `source/prompts.ts`, `tools.ts`, `guardrails.ts` | L2/L3 services. |
| `source/usage.ts`, `cache.ts` | Cost, quotas, reservations, cache. |
| `source/evals.ts`, `experiments.ts`, `batches.ts` | L4/L5 services. |
| `source/governance.ts`, `compat.ts` | Trust and OpenAI compatibility. |
| `source/cqrs/`, `controllers/`, `graphql/` | Surfaces; one service per action. |
| `source/cli/`, `commands/` | CLI golden path and administration. |
| `source/persistence/` | Canonical entities and ORM-agnostic generator. |
| `tests/` | Contract, integration, security and CLI tests. |

## Non-negotiable rules

1. **No secret or raw PII** in logs, errors, events, snapshots or tests.
2. **Tenant server-side only.** Ignore or reject a client-provided tenant.
3. **No provider SDK import in the core.** HTTP adapters implement `ProviderAdapter`.
4. **No tool execution.** Return validated `ToolCall` values; execution belongs to `@raiton/agents`.
5. **No price or capability guessing.** Catalog and `PriceBook` are the source of truth.
6. **Fail closed** for auth, residency, quotas and security guardrails.
7. **Idempotent billable calls.** Same key + same payload returns the same result; different payload is a conflict.
8. **Cache key includes** tenant, principal scope, model, prompt version, policy, tools, parameters and locale.
9. **Append-only usage.** Never mutate a previous usage record.
10. **Do not import** `@raiton/agents`, `knowledge`, `studio`, `vault` or `compliance`.

## Development workflow

```bash
bun install
bun test tests
bun run typecheck
```

Before adding a capability:

- Add its definition and dependencies in `source/types.ts`.
- Extend the memory adapter and canonical persistence model.
- Add config defaults, validation and a preset if relevant.
- Implement the service with typed errors from `source/errors.ts`.
- Expose CQRS + HTTP + CLI (and GraphQL when useful).
- Add tests covering success, refusal, tenant isolation and no-secret logs.
- Update `README.md`, `README.fr.md`, `llms.txt`, `docs/errors.*`, `docs/migration.*` and `specs/`.

## Provider checklist

- Honest capabilities (no advertised operation without an implementation).
- Usage normalised; provider usage wins for billing.
- Error classification: 401/403 permanent, 429 retryable, 5xx retryable, 200-with-error detected.
- No raw request/response logged by default.
- Contract test on the fake and at least one HTTP mock.

## Definition of done

- `bun test tests` green, `bun run typecheck` green.
- Golden path offline still works.
- No secret or PII leak in snapshots.
- Documentation and error catalogue updated.
- Public contract changes are major-versioned with a migration note.
