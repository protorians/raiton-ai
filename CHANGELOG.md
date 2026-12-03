# Journal des modifications

Toutes les évolutions notables de `@raiton/ai` sont documentées ici.
Le format suit [Keep a Changelog](https://keepachangelog.com/fr/1.1.0/) et le
versionnage suit [SemVer](https://semver.org/lang/fr/). La version du contrat
public (`CONTRACT_VERSION`) est suivie séparément de la version du paquet.

## [Unreleased]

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

[Unreleased]: https://github.com/protorians/raiton-ai/compare/v0.1.0...HEAD
[0.1.0]: https://github.com/protorians/raiton-ai/releases/tag/v0.1.0
