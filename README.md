# `@raiton/ai` — Gateway IA

> Passerelle multi-fournisseurs, prompts versionnés, outils, coûts, guardrails, cache et évaluations.

**Famille** : IA & Agents  
**Vague** : Vague 1 — Agent-native  
**Priorité** : P0  
**Statut** : implémenté — révision 2 (socle L0 → L5, adaptateur mémoire et fake provider)  
**Framework cible** : Raiton `6.20.0-beta.41` (plage supportée vérifiée au démarrage)

## Rôle

`@raiton/ai` est la passerelle IA indépendante des fournisseurs. Elle unifie les appels de complétion, d'embeddings, de rerank, d'images, d'audio et de modération derrière des contrats schema-first, et fournit le routage, les prompts versionnés, les outils, les guardrails, le suivi des coûts, le cache, les évaluations et l'observabilité. Elle ne contient aucune logique d'agent : elle est le socle modèle consommé par `@raiton/agents`, `@raiton/knowledge`, `@raiton/studio` et les modules métier.

## Démarrer sans clé (5 minutes)

Le module fournit un fournisseur fake déterministe pour découvrir la gateway hors ligne, sans compte ni secret.

```bash
bun add @raiton/ai
bunx raiton ai init --preset fake
bunx raiton ai doctor
bunx raiton ai chat "Résume ce texte en une phrase." --provider fake --explain
bunx raiton ai embed "bonjour" --provider fake
bunx raiton ai eval --dataset ./ai/evals/demo.jsonl --provider fake
```

`init` génère une configuration versionnable, un plugin, un adaptateur de persistance en mémoire, un `FakeProvider`, un plan de migration, un manifeste, un exemple de prompt typé et un dataset d'évaluation d'exemple. `doctor` vérifie la configuration, les dépendances, les migrations et la santé des fournisseurs.

> L'évaluation du golden path est un runner de démonstration déterministe (L0). Les évaluations complètes, juges calibrés et portes CI arrivent en L4.

## Capacités

| Capacité | Description | Dépend de |
|---|---|---|
| `providers` | Connecteurs OpenAI, Anthropic, Google, Mistral, Azure, Bedrock, Ollama et compatibles. | — |
| `models` | Catalogue versionné et signé : capacités, limites, modalités, tarifs, retrait. | providers |
| `routing` | Sélection par contraintes, coût, latence, qualité, résidence ; fallback et dégradation. | models |
| `streaming` | SSE/WebSocket, événements typés, reprise, annulation, coût partiel. | models |
| `prompts` | Prompts immuables, variables typées, partials, locales, A/B, revue, signature, rollback. | models |
| `tools` | *Function calling*, appels parallèles, validation ; la gateway n'exécute pas les outils. | prompts |
| `guardrails` | PII, injection directe/indirecte, modération, sortie sûre, modes de défaillance. | prompts |
| `usage` | Registre immuable, quotas, budgets, réservations, réconciliation, refacturation. | providers |
| `cache` | Cache exact et sémantique opt-in, clé canonique, invalidation, intégrité. | models |
| `evals` | Datasets, scorers, juges calibrés, comparaisons statistiques, portes CI. | prompts |
| `experiments` | A/B, canary, shadow, exposition stable, arrêt automatique. | evals, routing |
| `multimodal` | Vision, image, transcription, synthèse vocale, repli explicite. | models |
| `batches` | Traitements asynchrones par lots avec reprise et réconciliation. | providers, usage |
| `governance` | Résidence, BYOK, allowlist, classification, rétention, DSR, audit, *kill switch*. | auth, vault, compliance (optionnels) |
| `compat` | Endpoint compatible OpenAI avec les mêmes gardes. | routing, guardrails |
| `prompt-ops` | Lint, diff, playground, estimation de coût, comparaison de versions. | prompts |
| `cost-ops` | Prévision, alertes, refacturation, export. | usage |

## Surfaces

- **REST** : routes générées depuis les contrats schema-first, OpenAPI et client typé.
- **GraphQL** : surface optionnelle déléguée aux mêmes handlers et gardes.
- **MCP** : `ai.chat`, `ai.embed`, `ai.rerank`, `ai.transcribe`, `ai.speech`, `ai.image`, `ai.models`, `ai.cost`, `ai.prompt`, `ai.eval`, `ai.route.explain`, avec ressources et prompts MCP.
- **CLI** : `raiton ai init`, `doctor`, `generate`, `providers`, `models`, `prices`, `chat`, `embed`, `rerank`, `transcribe`, `speak`, `image`, `cost`, `usage`, `eval`, `experiment`, `batch`, `prompt`, `cache`, `route`, `policy`, `compat`, `playground`.
- **Compatible OpenAI** : `/v1/chat/completions`, `/v1/embeddings`, `/v1/models` (optionnel, mêmes auth, tenant, quotas et guardrails).
- **Studio** : ressources d'administration générées depuis les contrats.

## Dépendances et direction

| Module | Relation | Règle |
|---|---|---|
| `@raiton/agents` | Consommateur | Consomme les modèles, outils et sorties structurées ; jamais importé par `ai`. |
| `@raiton/knowledge` | Consommateur | Consomme les embeddings et le rerank ; jamais importé par `ai`. |
| `@raiton/studio` | Consommateur | Génère ses ressources depuis les contrats ; jamais importé par `ai`. |
| `@raiton/payments` | Consommateur | Consomme l'usage et les quotas ; jamais importé par `ai`. |
| `@raiton/auth` | Hook optionnel | Principal, scopes, quotas ; un mode local minimal est fourni. |
| `@raiton/vault` | Hook optionnel | Secrets, chiffrement, signature, rotation, index aveugle ; un resolver local est fourni. |
| `@raiton/compliance` | Hook optionnel | Classification, rétention, DSR, preuve ; une politique locale est fournie. |
| `@raiton/storage` | Hook optionnel | Médias et sorties de lots ; un adaptateur local est fourni pour les tests. |

## Spécifications

| Code | Spécification | Priorité | Statut |
|---|---|---|---|
| 001 | [Socle `@raiton/ai`](./specs/001-ai-foundation/spec.md) | P0 | Révision 2 — implémentée |
| 001-I | [Traçabilité d'implémentation](./specs/001-ai-foundation/implementation.md) | — | 85 tests, typecheck vert |
| 001-Q | [Checklist de qualité](./specs/001-ai-foundation/checklists/requirements.md) | — | À revalider |
| 001-C | [Challenge et décisions](./specs/001-ai-foundation/challenge.md) | — | Révision 2 |
| 001-E | [Catalogue d'erreurs](./specs/001-ai-foundation/annexes/error-catalog.md) | — | Révision 2 |

Les specs `002` à `006` seront extraites après validation du socle : prompts/outils, confiance/gouvernance, évaluations/expériences, multimodal/lots/cost-ops, compatibilité/DX.

## Standard « Raiton Module 2026 »

La révision 2 définit la **cible**. L'implémentation de référence couvre les cases ci-dessous.

- [x] Capacités activables et configuration validée.
- [x] Contrat d'adaptateur, adaptateur de persistance in-memory, fake provider et génération ORM.
- [x] Contrats schema-first → REST, OpenAPI, client, MCP, structured outputs.
- [x] CQRS, événements, files, outbox et idempotence.
- [x] CLI, diagnostic, migrations et ressources Studio.
- [x] Hooks vault, compliance et IA optionnels.
- [x] Documentation FR/EN, tests, snapshots et catalogue d'erreurs.

## Implémentation

- **Code** : `source/` (kernel, gateway, providers, routing, prompts, tools, guardrails, usage, cache, evals, experiments, multimodal, batches, governance, compat, CQRS, REST, GraphQL, CLI, persistance).
- **Tests** : `bun test tests` — golden path, fournisseurs fake/HTTP, routage, cache multi-tenant, prompts, outils, guardrails, quotas, évals, expériences, lots, compatibilité, persistance, CLI et sécurité.
- **Documentation** : [README FR](./README.fr.md), [README EN](./README.en.md), [catalogue d'erreurs FR](./docs/errors.fr.md), [catalogue EN](./docs/errors.md), [`llms.txt`](./llms.txt), [`AGENTS.md`](./AGENTS.md).
- **Exemples** : [`examples/`](./examples).

> Les connecteurs HTTP sont fournis ; la signature AWS SigV4 de Bedrock et les uploads binaires média doivent être fournis par l'adaptateur hôte ou un hook `@raiton/storage`. Les specs `002+` restent la référence pour les détails avancés de prompts, confiance, évaluations, multimodal et compatibilité.

## Challenge et garanties

La révision 2 corrige plusieurs failles de la v1 : méga-spec non planifiable, confusion des adaptateurs, absence de *tool calling*, sécurité incomplète, coût non réconciliable, streaming sous-spécifié, cache dangereux, prompts non gouvernés, guardrails sans modes de défaillance et évaluations non fiables. Voir :

- [Challenge complet](./specs/001-ai-foundation/challenge.md)
- [Modèle de confiance et invariants](./specs/001-ai-foundation/spec.md) (section 3)
- [Catalogue d'erreurs](./specs/001-ai-foundation/annexes/error-catalog.md)

## Démarrer avec SpecKit

> Le scaffold `.specify/` et les skills `.agents/skills/` sont mutualisés depuis `raiton-auth`. Copier ces dossiers dans le module (ou exécuter SpecKit depuis le dépôt du module) avant de lancer les commandes.

```bash
# Depuis le dossier du module
$speckit-clarify specs/001-ai-foundation/spec.md
$speckit-plan specs/001-ai-foundation/spec.md
$speckit-tasks specs/001-ai-foundation/spec.md
```
