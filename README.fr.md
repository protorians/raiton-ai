# `@raiton/ai` — passerelle IA

> Passerelle multi-fournisseurs, prompts versionnés, outils, coûts, guardrails, cache et évaluations pour Raiton.

[English](./README.md) | **Français**

## Démarrage sans clé

```bash
bun add @raiton/ai
bunx raiton ai init --preset fake
bunx raiton ai doctor
bunx raiton ai chat "Résume ce texte en une phrase." --provider fake --explain
bunx raiton ai embed "bonjour" --provider fake
bunx raiton ai eval --dataset ./ai/evals/demo.jsonl --provider fake
```

`init` produit `raiton-ai.config.json`, `raiton.config.ts`, `main.console.ts`, un plugin, un exemple de prompt typé, un dataset JSONL, un plan de migration et un manifeste de persistance. Aucun secret et aucun accès réseau ne sont requis avec le preset `fake`.

## Ce qui est implémenté

| Capacité | Implémentation |
|---|---|
| `providers` | Contrat `ProviderAdapter`, `FakeProvider` déterministe, adaptateurs HTTP OpenAI, Anthropic, Google, Mistral, Azure, Bedrock, Ollama et compatibles. |
| `models` | Catalogue signé, alias (`fast`, `cheap`, `smart`, `local`, `eu`), prix, fenêtres, retrait et `PriceBook`. |
| `routing` | Politiques versionnées, candidats scorés, contraintes (outils, schéma, contexte, résidence, coût), fallback, dégradation et `RouteDecision` persistée. |
| `streaming` | `StreamSession` rejouable, événements typés, reprise par `Last-Event-ID`, annulation, backpressure et coût partiel. |
| `prompts` | Versions immuables, variables typées, partials, locales, A/B stable, signature HMAC, revue, lint, diff, rollback et dépréciation. |
| `tools` | `ToolDefinition`, validation JSON Schema stricte, appels parallèles normalisés ; la gateway n'exécute jamais les outils. |
| `guardrails` | PII (masquage/tokenisation réversible), injection directe et indirecte, modération, schéma de sortie, fail-closed et fenêtre de streaming. |
| `usage` | Registre append-only, `PriceBook`, réservations atomiques, quotas, règlement, remboursement, réconciliation, export et prévision. |
| `cache` | Cache exact et sémantique opt-in, clé canonique multi-dimension, isolation tenant, intégrité, single-flight, invalidation et purge DSR. |
| `evals` | Datasets versionnés, scorers déterministes, juge calibré, intervalles bootstrap, quarantaine, porte CI et feedback. |
| `experiments` | A/B, canary et shadow, assignation stable, exposition et arrêt automatique. |
| `multimodal` | Image, vision, transcription, synthèse vocale et refus explicite des modalités non supportées. |
| `batches` | Lots idempotents, manifeste, échecs partiels, reprise, annulation, expiration et export. |
| `governance` | Résidence, allowlist, SSRF, BYOK, kill switch, audit, rétention et DSR. |
| `compat` | `/v1/chat/completions`, `/v1/embeddings`, `/v1/models` avec les mêmes gardes. |
| `prompt-ops`, `cost-ops` | Lint/diff/playground et prévision/export/refacturation. |

## Artifact Bridge

Le Bolt se consomme via l'**Artifact Bridge** Raiton, chemin d'intégration par défaut. Son `package.json` déclare :

```json
"raiton": { "artifacts": "./source/artifacts.ts" }
```

Le bridge découvre et monte `AiPlugin`, `GatewayController`, `AiAdminController`, `AiMaintenanceScheduler`, `AiBatchProcessor`, `AiMcpServer`, les handlers CQRS, les événements, les resolvers GraphQL et les contrats HTTP. Le code applicatif n'appelle pas `app.register(new AiPlugin())` et ne monte aucun contrôleur à la main. Le plugin programmatique reste disponible via `@raiton/ai/plugin` pour les intégrations hors bridge.

## Surfaces

- **REST** : `GatewayController` (`/ai/chat`, `/ai/chat/stream`, `/ai/embed`, `/ai/rerank`, `/ai/image`, `/ai/transcribe`, `/ai/speech`, `/ai/moderate`, `/ai/models`, `/ai/route/explain`) et `AiAdminController` (usage, coût, prompts, évals, expériences, lots, politiques, audit).
- **SSE** : `POST /ai/chat/stream` retourne `text/event-stream`, rejoue via `Last-Event-ID` et propage l'annulation au fournisseur.
- **GraphQL** : resolver optionnel délégué aux mêmes handlers CQRS.
- **MCP** : un serveur runtime (`AiMcpServer`) enregistre `ai.chat`, `ai.embed`, `ai.rerank`, `ai.image`, `ai.transcribe`, `ai.speech`, `ai.models`, `ai.cost`, `ai.prompt` et `ai.route.explain` avec scopes, ressources et prompts.
- **CLI** : `raiton ai init`, `doctor`, `generate`, `providers`, `models`, `prices`, `chat`, `embed`, `rerank`, `transcribe`, `speak`, `image`, `cost`, `usage`, `eval`, `experiment`, `batch`, `prompt`, `cache`, `route`, `policy`, `compat`, `playground`, `add`, `remove`, `capabilities`, `upgrade`.
- **Compatible OpenAI** : `CompatController` (`/v1/*`).

Toutes les surfaces externes convergent vers les mêmes handlers CQRS. Une capacité désactivée est retirée à la frontière (`AI-1009_CAPABILITY_DISABLED`), les principaux externes doivent porter des scopes (`SCOPE_DENIED`), et le chemin de données publie des événements typés, des spans OTel et des métriques Prometheus.

## Architecture

```text
source/
  types.ts, errors.ts, config.ts       contrats et catalogue
  adapters/memory.ts                   persistance de référence
  providers/                           fake + connecteurs HTTP + registre
  catalog.ts, router.ts                modèles, prix, routage
  gateway.ts                           orchestration chat/embed/multimodal
  prompts.ts, tools.ts, guardrails.ts  L2/L3
  usage.ts, cache.ts                   coût et cache
  evals.ts, experiments.ts, batches.ts L4/L5
  governance.ts, compat.ts             confiance et compatibilité
  cqrs/, controllers/, graphql/        surfaces
  cli/, commands/                      DX
  persistence/                         modèle canonique + générateur ORM
  plugin.ts, kernel.ts                 intégration Raiton
tests/                                 126 tests unitaires et d'intégration
```

## Sécurité

- Le tenant est résolu côté serveur, jamais depuis le corps de la requête.
- Aucun secret n'apparaît dans les erreurs, événements, logs ou snapshots.
- Les URL privées, loopback et link-local sont bloquées par défaut (SSRF).
- Les guardrails de sécurité sont fail-closed ; un fail-open non critique est explicite et audité.
- Le cache inclut tenant, principal, modèle, version de prompt, politique, outils et locale dans sa clé.
- Les erreurs publiques portent un code stable, un statut HTTP, un caractère retryable, une remédiation et une ancre de documentation.

## Tests

```bash
bun test tests
bun run typecheck
```

Les tests couvrent le golden path, les fournisseurs fake et HTTP, le routage, le fallback, le cache multi-tenant, les prompts, les outils, les guardrails, l'usage, les quotas, les évals, les expériences, les lots, la compatibilité OpenAI, la persistance, le CLI, la sécurité et les exports.

## Documentation

- [Catalogue d'erreurs FR](./docs/errors.fr.md)
- [Error catalogue EN](./docs/errors.md)
- [Agent guide](./AGENTS.md)
- [`llms.txt`](./llms.txt)

## Licence

MIT.
