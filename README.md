# `@raiton/ai` — AI Gateway

> Provider-agnostic gateway, versioned prompts, tools, costs, guardrails, cache and evaluations.

**English** | [Français](./README.fr.md)

## Role

`@raiton/ai` is the provider-agnostic AI gateway. It unifies completion, embedding, rerank, image, audio and moderation calls behind schema-first contracts, and provides routing, versioned prompts, tools, guardrails, cost tracking, cache, evaluations and observability. It contains no agent logic: it is the model foundation consumed by `@raiton/agents`, `@raiton/knowledge`, `@raiton/studio` and business modules.

## Start without a key (5 minutes)

The module ships a deterministic fake provider so you can explore the gateway offline, with no account or secret.

```bash
bun add @raiton/ai
bunx raiton ai init --preset fake
bunx raiton ai doctor
bunx raiton ai chat "Summarize this text in one sentence." --provider fake --explain
bunx raiton ai embed "hello" --provider fake
bunx raiton ai eval --dataset ./ai/evals/demo.jsonl --provider fake
```

`init` generates a versionable configuration, a plugin, an in-memory persistence adapter, a `FakeProvider`, a migration plan, a manifest, a typed prompt sample and a sample evaluation dataset. `doctor` checks the configuration, dependencies, migrations and provider health.

> Golden-path evaluation is a deterministic demo runner (L0). Full evaluations, calibrated judges and CI gates arrive in L4.

## Capabilities

| Capability | Description | Depends on |
|---|---|---|
| `providers` | OpenAI, Anthropic, Google, Mistral, Azure, Bedrock, Ollama and compatible connectors. | — |
| `models` | Versioned and signed catalog: capabilities, limits, modalities, prices, retirement. | providers |
| `routing` | Selection by constraints, cost, latency, quality, residency; fallback and degradation. | models |
| `streaming` | SSE/WebSocket, typed events, resume, cancellation, partial cost. | models |
| `prompts` | Immutable prompts, typed variables, partials, locales, A/B, review, signature, rollback. | models |
| `tools` | Function calling, parallel calls, validation; the gateway does not execute tools. | prompts |
| `guardrails` | PII, direct/indirect injection, moderation, safe output, failure modes. | prompts |
| `usage` | Immutable registry, quotas, budgets, reservations, reconciliation, rebilling. | providers |
| `cache` | Opt-in exact and semantic cache, canonical key, invalidation, integrity. | models |
| `evals` | Datasets, scorers, calibrated judges, statistical comparisons, CI gates. | prompts |
| `experiments` | A/B, canary, shadow, stable exposure, automatic stop. | evals, routing |
| `multimodal` | Vision, image, transcription, speech synthesis, explicit fallback. | models |
| `batches` | Asynchronous batch processing with resume and reconciliation. | providers, usage |
| `governance` | Residency, BYOK, allowlist, classification, retention, DSR, audit, kill switch. | auth, vault, compliance (optional) |
| `compat` | OpenAI-compatible endpoint with the same guards. | routing, guardrails |
| `prompt-ops` | Lint, diff, playground, cost estimation, version comparison. | prompts |
| `cost-ops` | Forecast, alerts, rebilling, export. | usage |

## Artifact Bridge

The Bolt is consumed through the Raiton **Artifact Bridge**, the default integration path. Its `package.json` declares:

```json
"raiton": { "artifacts": "./source/artifacts.ts" }
```

The bridge discovers and mounts `AiPlugin`, `GatewayController`, `AiAdminController`, `AiMaintenanceScheduler`, `AiBatchProcessor`, `AiMcpServer`, the CQRS handlers, events, GraphQL resolvers and HTTP contracts. Application code does not call `app.register(new AiPlugin())` or mount a controller manually. The programmatic plugin stays available through `@raiton/ai/plugin` for integrations outside the bridge.

## Surfaces

- **REST**: routes generated from schema-first contracts, OpenAPI and typed client.
- **GraphQL**: optional surface delegating to the same CQRS handlers and guards.
- **SSE**: `POST /ai/chat/stream` with typed event frames, replay and provider-aware cancellation.
- **MCP**: `ai.chat`, `ai.embed`, `ai.rerank`, `ai.transcribe`, `ai.speech`, `ai.image`, `ai.models`, `ai.cost`, `ai.prompt`, `ai.eval`, `ai.route.explain`, with MCP resources and prompts.
- **CLI**: `raiton ai init`, `doctor`, `generate`, `providers`, `models`, `prices`, `chat`, `embed`, `rerank`, `transcribe`, `speak`, `image`, `cost`, `usage`, `eval`, `experiment`, `batch`, `prompt`, `cache`, `route`, `policy`, `compat`, `playground`.
- **OpenAI-compatible**: `/v1/chat/completions`, `/v1/embeddings`, `/v1/models` (optional, same auth, tenant, quotas and guardrails).
- **Studio**: admin resources generated from the contracts.

## Dependencies and direction

| Module | Relationship | Rule |
|---|---|---|
| `@raiton/agents` | Consumer | Consumes models, tools and structured outputs; never imported by `ai`. |
| `@raiton/knowledge` | Consumer | Consumes embeddings and rerank; never imported by `ai`. |
| `@raiton/studio` | Consumer | Generates its resources from the contracts; never imported by `ai`. |
| `@raiton/payments` | Consumer | Consumes usage and quotas; never imported by `ai`. |
| `@raiton/auth` | Optional hook | Principal, scopes, quotas; a minimal local mode is provided. |
| `@raiton/vault` | Optional hook | Secrets, encryption, signing, rotation, blind index; a local resolver is provided. |
| `@raiton/compliance` | Optional hook | Classification, retention, DSR, evidence; a local policy is provided. |
| `@raiton/storage` | Optional hook | Media and batch outputs; a local adapter is provided for tests. |

## Specifications

| Code | Specification | Priority | Status |
|---|---|---|---|
| 001 | [`@raiton/ai` foundation](./specs/001-ai-foundation/spec.md) | P0 | Revision 2 — implemented |
| 001-I | [Implementation traceability](./specs/001-ai-foundation/implementation.md) | — | 126 tests, typecheck green |
| 001-Q | [Quality checklist](./specs/001-ai-foundation/checklists/requirements.md) | — | To revalidate |
| 001-C | [Challenge and decisions](./specs/001-ai-foundation/challenge.md) | — | Revision 2 |
| 001-E | [Error catalogue](./specs/001-ai-foundation/annexes/error-catalog.md) | — | Revision 2 |

Specs `002` through `006` will be extracted once the foundation is validated: prompts/tools, trust/governance, evaluations/experiments, multimodal/batches/cost-ops, compatibility/DX.

## "Raiton Bolt 2026" standard

Revision 2 defines the **target**. The reference implementation covers the boxes below.

- [x] Capabilities can be enabled and configuration is validated.
- [x] Adapter contract, in-memory persistence adapter, fake provider and ORM generation.
- [x] Schema-first contracts → REST, OpenAPI, client, MCP, structured outputs.
- [x] CQRS, events, queues, outbox and idempotency.
- [x] CLI, diagnostics, migrations and Studio resources.
- [x] Optional vault, compliance and AI hooks.
- [x] FR/EN documentation, tests, snapshots and error catalogue.

## Implementation

- **Code**: `source/` (kernel, gateway, providers, routing, prompts, tools, guardrails, usage, cache, evals, experiments, multimodal, batches, governance, compat, CQRS, REST, GraphQL, CLI, persistence).
- **Tests**: `bun test tests` — golden path, fake/HTTP providers, routing, multi-tenant cache, prompts, tools, guardrails, quotas, evals, experiments, batches, compatibility, persistence, CLI and security.
- **Documentation**: [French README](./README.fr.md), [French error catalogue](./docs/errors.fr.md), [English catalogue](./docs/errors.md), [migration guide](./docs/migration.md) / [guide de migration](./docs/migration.fr.md), [`llms.txt`](./llms.txt), [`AGENTS.md`](./AGENTS.md).
- **Examples**: [`examples/`](./examples).

> HTTP connectors are provided, including AWS SigV4 Bedrock signing, OpenAI/Azure transcription and speech synthesis, Google embeddings and Mistral rerank. Persistent binary uploads remain handled by an `@raiton/storage` hook. Specs `002+` remain the reference for advanced prompts, trust, evaluations, multimodal and compatibility details.

## Challenge and guarantees

Revision 2 fixes several v1 flaws: unplannable mega-spec, adapter confusion, missing tool calling, incomplete security, unreconcilable cost, under-specified streaming, unsafe cache, ungoverned prompts, guardrails without failure modes and unreliable evaluations. See:

- [Full challenge](./specs/001-ai-foundation/challenge.md)
- [Trust model and invariants](./specs/001-ai-foundation/spec.md) (section 3)
- [Error catalogue](./specs/001-ai-foundation/annexes/error-catalog.md)

## Getting started with SpecKit

> The `.specify/` scaffold and `.agents/skills/` skills are shared from `raiton-auth`. Copy these folders into the module (or run SpecKit from the module repository) before running the commands.

```bash
# From the module directory
$speckit-clarify specs/001-ai-foundation/spec.md
$speckit-plan specs/001-ai-foundation/spec.md
$speckit-tasks specs/001-ai-foundation/spec.md
```
