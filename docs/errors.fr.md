# Catalogue d erreurs public — `@raiton/ai`

**Version du catalogue** : 1.0  
**Contrat** : 1.0.0  
**Langue de référence** : français (anglais : `docs/errors.md`)

Chaque code public est stable, documenté, traduit et ne contient jamais de secret, de token ni de PII brute.

## Configuration et socle

| Code | HTTP | Retryable | Message | Remédiation |
|---|---|---|---|---|
| `AI-1001_CONFIG_INVALID` | 500 | non | La configuration du module est invalide. | Corriger les champs listés, puis relancer `raiton ai doctor`. |
| `AI-1002_CAPABILITY_DEPENDENCY_MISSING` | 500 | non | Une capacité requise est désactivée ou absente. | Activer la capacité manquante ou retirer la capacité dépendante. |
| `AI-1003_SECRET_MISSING` | 500 | non | Un secret ou une référence de secret est absent. | Configurer le secret dans le vault ou le resolver local. |
| `AI-1004_ADAPTER_INCOMPLETE` | 500 | non | Un adaptateur ne couvre pas toutes les opérations requises. | Implémenter les opérations listées ou choisir l'adaptateur de référence. |
| `AI-1005_MIGRATION_PENDING` | 503 | non | Une migration est en attente. | Exécuter la migration en environnement contrôlé. |
| `AI-1006_DUPLICATE_PACKAGE` | 500 | non | Deux copies du module ou du framework sont présentes. | Dédupliquer les dépendances et reconstruire le graphe. |
| `AI-1007_CONFIG_VERSION_UNSUPPORTED` | 500 | non | La version de configuration n'est pas supportée. | Suivre le guide de migration. |
| `AI-1008_PROVIDER_CONFIG_INVALID` | 500 | non | La configuration d'un fournisseur est invalide. | Vérifier le type, l'URL, la région et les capacités déclarées. |
| `AI-1009_CAPABILITY_DISABLED` | 404 | non | La capacité demandée est désactivée sur cette surface. | Activer la capacité dans la configuration ou retirer l'appel. |

## Fournisseurs et modèles

| Code | HTTP | Retryable | Message | Remédiation |
|---|---|---|---|---|
| `AI-2001_PROVIDER_UNAVAILABLE` | 503 | oui | Le fournisseur est indisponible. | Réessayer, vérifier la santé ou activer un fallback. |
| `AI-2002_PROVIDER_TIMEOUT` | 504 | oui | Le fournisseur n'a pas répondu dans le délai imparti. | Réessayer avec un timeout ou un modèle de repli. |
| `AI-2003_PROVIDER_RATE_LIMITED` | 429 | oui | La limite de débit du fournisseur est atteinte. | Respecter `Retry-After` ou basculer sur un autre fournisseur. |
| `AI-2004_PROVIDER_AUTH_FAILED` | 502 | non | L'authentification fournisseur a échoué. | Vérifier la clé, sa rotation et ses droits. |
| `AI-2005_PROVIDER_CONTENT_FILTERED` | 422 | non | Le fournisseur a filtré le contenu. | Modifier la requête ou la politique de modération. |
| `AI-2006_PROVIDER_BAD_RESPONSE` | 502 | oui | La réponse fournisseur est invalide ou inattendue. | Vérifier le contrat de l'adaptateur et les logs masqués. |
| `AI-2007_MODEL_NOT_FOUND` | 404 | non | Le modèle demandé n'existe pas dans le catalogue. | Vérifier le nom, l'alias ou rafraîchir le catalogue. |
| `AI-2008_CONTEXT_WINDOW_EXCEEDED` | 413 | non | La requête dépasse la fenêtre de contexte du modèle. | Réduire l'entrée ou choisir un modèle à contexte plus large. |
| `AI-2009_MODEL_RETIRED` | 410 | non | Le modèle est retiré. | Migrer vers le modèle de remplacement indiqué. |
| `AI-2010_MODEL_CAPABILITY_UNSUPPORTED` | 422 | non | Le modèle ne supporte pas la capacité demandée. | Choisir un modèle compatible ou activer un fallback autorisé. |
| `AI-2011_RESIDENCY_BLOCKED` | 403 | non | La résidence ou l'allowlist interdit ce fournisseur. | Choisir un fournisseur autorisé pour le tenant. |
| `AI-2012_SSRF_BLOCKED` | 403 | non | L'URL de sortie est bloquée par la politique réseau. | Utiliser un fournisseur allowlisté. |
| `AI-2013_PROVIDER_QUOTA_EXHAUSTED` | 429 | oui | Le quota fournisseur est épuisé. | Basculer sur un autre fournisseur ou attendre le reset. |

## Routage

| Code | HTTP | Retryable | Message | Remédiation |
|---|---|---|---|---|
| `AI-3001_ROUTE_NO_CANDIDATE` | 422 | non | Aucun modèle ne satisfait les contraintes. | Assouplir les contraintes ou ajouter un fournisseur. |
| `AI-3002_ROUTE_BUDGET_EXCEEDED` | 402 | non | Le plafond de coût de la requête est dépassé. | Réduire la requête ou choisir un modèle moins coûteux. |
| `AI-3003_ROUTE_POLICY_INVALID` | 500 | non | La politique de routage est invalide. | Corriger les règles, les poids ou la chaîne de fallback. |
| `AI-3004_ROUTE_FALLBACK_EXHAUSTED` | 503 | oui | Tous les fallbacks ont échoué. | Vérifier la santé des fournisseurs et la politique. |
| `AI-3005_ROUTE_DEGRADED` | 200 | non | La requête a été servie en mode dégradé. | Vérifier la matrice de dégradation et l'audit. |
| `AI-3006_ROUTE_RATE_LIMITED` | 429 | oui | La limite de débit de la gateway est atteinte. | Respecter `Retry-After`. |

## Prompts, sorties et outils

| Code | HTTP | Retryable | Message | Remédiation |
|---|---|---|---|---|
| `AI-4001_PROMPT_VARIABLE_INVALID` | 422 | non | Une variable de prompt est manquante ou invalide. | Corriger le schéma d'entrée ou la valeur fournie. |
| `AI-4002_PROMPT_VERSION_NOT_FOUND` | 404 | non | La version de prompt demandée est introuvable. | Vérifier l'alias, le canal ou la version. |
| `AI-4003_PROMPT_DEPRECATED` | 200 | non | Le prompt est déprécié. | Planifier la migration avant la date de retrait. |
| `AI-4004_OUTPUT_SCHEMA_INVALID` | 422 | non | La sortie ne respecte pas le schéma attendu. | Vérifier le prompt, le schéma ou la politique de réparation. |
| `AI-4005_TOOL_SCHEMA_INVALID` | 422 | non | Le schéma d'outil est invalide ou non supporté. | Corriger le schéma ou changer de modèle. |
| `AI-4006_TOOL_CALL_INVALID` | 422 | non | Le modèle a produit un appel d'outil invalide. | Vérifier les arguments, le mode strict ou la réparation. |
| `AI-4007_TOOL_NOT_SUPPORTED` | 422 | non | Le modèle ne supporte pas les outils. | Choisir un modèle compatible. |
| `AI-4008_PROMPT_RENDER_FAILED` | 422 | non | Le rendu du prompt a échoué. | Vérifier les variables, les partials et les rôles. |
| `AI-4009_PROMPT_LINT_FAILED` | 422 | non | Le lint de prompt a échoué. | Corriger les variables, le coût ou le risque d'injection. |

## Guardrails

| Code | HTTP | Retryable | Message | Remédiation |
|---|---|---|---|---|
| `AI-5001_GUARDRAIL_BLOCKED` | 422 | non | La requête ou la réponse a été bloquée par un guardrail. | Modifier le contenu ou la politique. |
| `AI-5002_GUARDRAIL_UNAVAILABLE` | 503 | oui | Un guardrail critique est indisponible. | Rétablir le guardrail ou attendre. |
| `AI-5003_PII_DETECTED` | 422 | non | Des données personnelles ont été détectées. | Masquer, tokeniser ou retirer les données. |
| `AI-5004_INJECTION_DETECTED` | 422 | non | Une tentative d'injection de prompt a été détectée. | Isoler le contenu, vérifier la provenance et auditer. |
| `AI-5005_MODERATION_BLOCKED` | 422 | non | Le contenu a été bloqué par la modération. | Modifier le contenu ou la politique. |
| `AI-5006_OUTPUT_UNSAFE` | 422 | non | La sortie ne respecte pas la politique de sûreté. | Vérifier le prompt ou la politique de sortie. |
| `AI-5007_GUARDRAIL_TIMEOUT` | 504 | oui | Le guardrail n'a pas répondu à temps. | Vérifier la latence ou le mode de défaillance. |

## Quotas, coût et idempotence

| Code | HTTP | Retryable | Message | Remédiation |
|---|---|---|---|---|
| `AI-6001_QUOTA_EXCEEDED` | 429 | non | Un quota est atteint. | Attendre le reset ou augmenter le quota. |
| `AI-6002_BUDGET_EXCEEDED` | 402 | non | Le budget d'usage du tenant est atteint. | Augmenter le budget ou réduire la consommation. |
| `AI-6003_BILLING_UNAVAILABLE` | 503 | oui | Le registre d'usage ou la réservation est indisponible. | Rétablir le stockage ou réessayer. |
| `AI-6004_IDEMPOTENCY_CONFLICT` | 409 | non | La clé d'idempotence est déjà utilisée avec une autre charge utile. | Utiliser une nouvelle clé ou la charge utile d'origine. |
| `AI-6005_PRICE_NOT_FOUND` | 500 | non | Aucun prix n'est disponible pour ce modèle et cette date. | Mettre à jour le `PriceBook`. |
| `AI-6006_RECONCILIATION_MISMATCH` | 500 | non | L'usage réconcilié diverge au-delà de la tolérance. | Investiguer l'écart et corriger la source. |
| `AI-6007_CURRENCY_UNSUPPORTED` | 422 | non | La devise demandée n'est pas supportée. | Choisir une devise supportée ou configurer un taux. |

## Cache

| Code | HTTP | Retryable | Message | Remédiation |
|---|---|---|---|---|
| `AI-7001_CACHE_CORRUPTED` | 500 | non | Une entrée de cache est corrompue. | Purger l'entrée et vérifier l'intégrité. |
| `AI-7002_CACHE_TENANT_MISMATCH` | 403 | non | Une entrée de cache ne correspond pas au tenant. | Purger et auditer ; ne jamais servir l'entrée. |
| `AI-7003_CACHE_UNAVAILABLE` | 503 | oui | Le cache est indisponible. | Continuer sans cache ou rétablir le service. |
| `AI-7004_CACHE_POISONING_SUSPECTED` | 500 | non | Une entrée de cache est suspecte. | Purger, auditer et renforcer l'intégrité. |
| `AI-7005_CACHE_BYPASSED` | 200 | non | Le cache a été contourné par politique. | Vérifier la politique de sensibilité. |

## Évaluations et expériences

| Code | HTTP | Retryable | Message | Remédiation |
|---|---|---|---|---|
| `AI-8001_EVAL_REGRESSION` | 422 | non | Une régression d'évaluation est détectée. | Corriger le prompt ou le modèle, puis relancer. |
| `AI-8002_EVAL_INCONCLUSIVE` | 422 | oui | L'évaluation n'est pas statistiquement concluante. | Augmenter l'échantillon ou réduire la variance. |
| `AI-8003_EVAL_BUDGET_EXCEEDED` | 402 | non | Le budget de l'évaluation est dépassé. | Réduire le dataset ou augmenter le budget. |
| `AI-8004_JUDGE_UNCALIBRATED` | 422 | non | Le juge LLM n'est pas calibré. | Calibrer avec un échantillon humain. |
| `AI-8005_EXPERIMENT_STOPPED` | 200 | non | Une expérience a été arrêtée par garde-fou. | Inspecter la raison et l'exposition. |

## Sécurité et gouvernance

| Code | HTTP | Retryable | Message | Remédiation |
|---|---|---|---|---|
| `AI-9001_TENANT_INVALID` | 403 | non | Le tenant est absent, inconnu ou étranger. | Vérifier le contexte d'authentification. |
| `AI-9002_SCOPE_DENIED` | 403 | non | Le scope requis est absent. | Accorder le scope ou utiliser un autre principal. |
| `AI-9003_RESIDENCY_BLOCKED` | 403 | non | La politique de résidence interdit l'opération. | Choisir une région ou un fournisseur autorisé. |
| `AI-9004_BYOK_REVOKED` | 403 | non | La clé BYOK du tenant est révoquée. | Renouveler la clé ou contacter le tenant. |
| `AI-9005_KILL_SWITCH_ACTIVE` | 503 | non | Un arrêt d'urgence est actif. | Attendre la levée ou contacter l'opérateur. |
| `AI-9006_ABUSE_DETECTED` | 429 | non | Un comportement abusif est détecté. | Vérifier la clé, le quota et le pattern. |
| `AI-9007_RETENTION_POLICY_BLOCKED` | 403 | non | La politique de rétention interdit l'opération. | Vérifier la classification et la base légale. |
| `AI-9008_DSR_FAILED` | 500 | oui | L'export ou la suppression DSR a échoué. | Réessayer et vérifier les copies. |

## Streaming

| Code | HTTP | Retryable | Message | Remédiation |
|---|---|---|---|---|
| `AI-9101_STREAM_DISCONNECTED` | 499 | oui | Le flux a été interrompu. | Reprendre avec `Last-Event-ID` ou relancer. |
| `AI-9102_STREAM_CANCELLED` | 499 | non | Le flux a été annulé. | Aucune action si l'annulation est volontaire. |
| `AI-9103_STREAM_BACKPRESSURE` | 429 | oui | Le consommateur est trop lent. | Ralentir, augmenter le buffer ou relancer. |
| `AI-9104_STREAM_GUARDRAIL_TERMINATED` | 422 | non | Le flux a été terminé par un guardrail. | Vérifier le contenu et la politique. |
| `AI-9105_STREAM_TIMEOUT` | 504 | oui | Le flux a dépassé le délai. | Relancer ou augmenter le timeout. |

## Compatibilité et migration

| Code | HTTP | Retryable | Message | Remédiation |
|---|---|---|---|---|
| `AI-9201_MIGRATION_REQUIRED` | 503 | non | Une migration est requise. | Exécuter la migration documentée. |
| `AI-9202_VERSION_INCOMPATIBLE` | 500 | non | La version du module ou du framework est incompatible. | Appliquer le guide de migration. |
| `AI-9203_CONTRACT_BREAKING` | 500 | non | Un contrat public a changé de façon incompatible. | Utiliser le codemod ou la version majeure adaptée. |
| `AI-9204_DEPRECATED_API` | 200 | non | L'API utilisée est dépréciée. | Planifier la migration avant le retrait. |

## Règles de maintenance

1. Un code publié ne change jamais de sens ; il peut être déprécié avec une date de retrait.
2. Tout nouveau code est ajouté au catalogue, traduit, documenté et couvert par un test.
3. Un code ne contient jamais de donnée dynamique ; les détails vont dans des champs structurés masqués.
4. Les codes retryable sont alignés sur la classification du routeur.
5. Le catalogue est versionné et publié dans `llms.txt` et la documentation.

