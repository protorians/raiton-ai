# Journal des modifications

Toutes les évolutions notables de `@raiton/ai` sont documentées ici.
Le format suit [Keep a Changelog](https://keepachangelog.com/fr/1.1.0/) et le
versionnage suit [SemVer](https://semver.org/lang/fr/). La version du contrat
public (`CONTRACT_VERSION`) est suivie séparément de la version du paquet.

## 0.4.1 — 2026-12-23

### Ajouté

- Décoration des artefacts montables (contrôleurs, handlers CQRS, résolveurs GraphQL, serveurs MCP, planificateurs et processeurs de file) avec `@Hookable()` afin de permettre leur observation via `@HookFor`, avec le test `tests/hookable.test.ts`.

### Modifié

- Cible Raiton relevée vers `6.23.2-beta.51` (`>=6.23.2-beta.51 <7.0.0`) dans le manifeste, la configuration et la documentation.

## [0.4.0] - 2026-12-21

### Ajouté

- Exposition des artefacts du Bolt via l’Artifact Bridge (`source/artifacts.ts`) et tests dédiés.

### Modifié

- Cible Raiton relevée vers `6.22.0-beta.48` (`>=6.22.0-beta.48 <7.0.0`) dans le manifeste, la configuration et la documentation.

### Documentation

- Suppression de `README.en.md` redondant (l’anglais reste dans `README.md`) et ajout du guide de migration français `docs/migration.fr.md`.

## [0.3.0] - 2026-12-03

Convergence des surfaces sur CQRS, SSE réel avec annulation au fournisseur,
application des capacités et des scopes, et observabilité du chemin de
données. Aucun changement cassant : les ajouts de contrat sont optionnels.

### Ajouté

- **Convergence CQRS** : REST, GraphQL et CLI délèguent désormais aux contrats
  CQRS (`dispatchCommand` / `dispatchQuery`) au lieu d'appeler les services.
- **SSE réel** : `POST /ai/chat/stream` retourne `text/event-stream` avec
  frames `id/event/data`, replay SSE via `Accept`, et annulation propagée au
  transport fournisseur (HTTP `AbortSignal`).
- **Capability gating** : routes, commandes CQRS/CLI et jobs vérifient la
  capacité active ; une surface désactivée répond
  `AI-1009_CAPABILITY_DISABLED` (404).
- **Scopes** : `ai:chat`, `ai:embed`, `ai:prompt:write`, `ai:usage:read`,
  `ai:governance`, `ai:admin` (wildcard) appliqués sur les surfaces externes ;
  `AI-9002_SCOPE_DENIED` sinon.
- **Observabilité** : événements typés publiés depuis le chemin de données,
  spans OTel (`withSpan`) et métriques Prometheus
  (`ai_requests_total`, `ai_request_duration_seconds`).
- **Specs** : extraction de `002` prompts/outils, `003` confiance/gouvernance,
  `004` évaluations/expériences, `005` multimodal/lots/cost-ops et `006`
  compatibilité/DX.

## [0.2.0] - 2026-12-03

Durcissement des appels facturables, surfaces complémentaires (MCP runtime,
génération ORM, streaming CLI) et documentation de migration. Aucun changement
cassant : les ajouts de contrat sont optionnels.

### Ajouté

- **MCP runtime** : `AiMcpServer` expose `ai.chat`, `ai.embed`, `ai.rerank`,
  `ai.image`, `ai.transcribe`, `ai.speech`, `ai.models`, `ai.cost`, `ai.prompt`
  et `ai.route.explain`, avec scopes, ressources et prompts ; la résolution du
  tenant reste côté serveur.
- **Fournisseurs** : signature AWS SigV4 pour Bedrock sans SDK, transcription,
  rerank et embeddings Google dans l'adaptateur HTTP, respect de `Retry-After`
  sur les erreurs réessayables.
- **Gateway** : revendication atomique des clés d'idempotence (rejeu, conflit,
  clé libérée après échec), réservation de budget et de quotas avant appel,
  route de modération, paramètres `topP` et `stop`.
- **Persistance** : génération d'un adaptateur `AiAdapter` complet par ORM
  (Prisma, TypeORM, Sequelize, générique), artefacts sélectionnables et
  colonnes de portée tenant/organisation.
- **CLI** : `chat --stream` (deltas sur stdout, JSON/CI préservés) et
  `chat --dry-run` (routage et coût estimés sans appel fournisseur), options
  `--orm`, `--dialect`, `--entity`, `--artifacts` et `--out` pour `generate`.
- **Benchmark** : `bun run bench` fournit un référentiel NFR (latences
  chat/embed/cache), sans porte CI.
- **Documentation** : `docs/migration.md` (mapping OpenAI, Anthropic et HTTP
  brut) et README restructuré avec `README.md` en entrée anglaise.

### Corrigé

- Les erreurs HTTP publiques renvoient leur statut réel au lieu d'une enveloppe
  `200` avec un corps d'erreur.
- Le cache sémantique est cloisonné par principal, modèle, version de prompt et
  politique ; la clé inclut les schémas d'outils et les paramètres
  d'échantillonnage.
- `PromptService.verify` recalcule le hash de contenu : un contenu altéré ne
  vérifie plus.
- Les réservations sont rattachées à leur quota exact, les unités expirées sont
  remboursées et la réconciliation passe par un enregistrement d'audit sans
  muter l'usage append-only.
- Les guardrails appliquent les actions et le mode de défaillance configurés.
- La maintenance ne purge plus les entrées de cache encore valides.

### Modifié

- `ChatInput` accepte des définitions d'outils sans champs de persistance et
  ajoute `topP` et `stop` ; `RerankInput` accepte `idempotencyKey` ;
  `BudgetReservation.quotaId` est optionnel.
- Les entités canoniques de portée tenant/organisation incluent les colonnes
  `tenant_id` et `organization_id` ; les réservations incluent `quota_id`.

## [0.1.0] - 2026-12-03

Premier socle public : gateway IA indépendante des fournisseurs, du niveau L0
au niveau L5, avec adaptateur mémoire et `FakeProvider` déterministe pour le
golden path hors ligne.

### Ajouté

- **Gateway** : complétion, streaming, embeddings, rerank, multimodal et
  modération derrière des contrats schema-first ; aucune exécution d'outil.
- **Fournisseurs** : `FakeProvider` déterministe et adaptateur HTTP avec
  registre, retry, disjoncteur et classification d'erreurs (401/403 permanents,
  429 et 5xx retryables, détection des réponses 200 porteuses d'erreur).
- **Catalogue et routage** : modèle versionné (capacités, limites, modalités,
  tarifs, retrait), alias, décision par contraintes de coût, latence, qualité et
  résidence, avec fallback et dégradation.
- **Prompts** : versions immuables, variables typées, partials, locales, A/B,
  revue, signature HMAC, lint, diff, rollback et dépréciation.
- **Outils** : *function calling*, appels parallèles et validation des
  `ToolCall` ; l'exécution reste du ressort de `@raiton/agents`.
- **Guardrails** : PII, injection directe et indirecte, modération, sortie sûre
  et modes de défaillance *fail closed*.
- **Usage et coûts** : registre append-only, quotas, budgets, réservations,
  réconciliation, prévision, alertes et refacturation.
- **Cache** : cache exact et sémantique opt-in, clé canonique (tenant,
  principal, modèle, version de prompt, politique, outils, locale), invalidation
  et intégrité.
- **Évaluations et expérimentations** : datasets, scorers, juges calibrés,
  comparaisons statistiques, portes CI, A/B, canary, shadow, exposition stable
  et arrêt automatique.
- **Lots** : traitements asynchrones avec reprise et réconciliation.
- **Gouvernance** : résidence, BYOK, allowlist, classification, rétention, DSR,
  audit et *kill switch*.
- **Compatibilité OpenAI** : endpoint compatible avec les mêmes gardes.
- **Surfaces** : CQRS, HTTP, GraphQL, contrôleurs, CLI (`init`, `doctor`,
  `chat`, `embed`, `eval`), commandes d'administration et webhooks/MCP.
- **Persistance** : modèle canonique et générateur ORM-agnostique.
- **Presets** : `fake`, `openai`, `anthropic`, `google`, `mistral`, `azure`,
  `bedrock`, `ollama` et `multi`.
- **Documentation et exemples** : `README.fr.md`, `README.en.md`, `llms.txt`,
  catalogue d'erreurs (`docs/errors.*`), `AGENTS.md` et exemples exécutables.
- **Tests** : 85 tests de contrat, d'intégration, de sécurité et de CLI.

[Unreleased]: https://github.com/protorians/raiton-ai/compare/v0.3.0...HEAD
[0.3.0]: https://github.com/protorians/raiton-ai/releases/tag/v0.3.0
[0.2.0]: https://github.com/protorians/raiton-ai/releases/tag/v0.2.0
[0.1.0]: https://github.com/protorians/raiton-ai/releases/tag/v0.1.0
