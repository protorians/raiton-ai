/**
 * Stable public error catalogue of @raiton/ai.
 *
 * Codes never change meaning. Every code carries an HTTP status, a retryable
 * flag, a French message (default), a remediation and a documentation anchor.
 * A public error never contains a secret, a token or raw PII.
 */
export interface AiErrorDefinition {
  code: string
  status: number
  message: string
  retryable: boolean
  remediation: string
  docsUrl: string
}

const DOCS = "https://github.com/protorians/raiton-ai/blob/main/docs/errors.md"

function define(
  code: string,
  status: number,
  message: string,
  remediation: string,
  retryable = false,
): AiErrorDefinition {
  return {code, status, message, remediation, retryable, docsUrl: `${DOCS}#${code.toLowerCase()}`}
}

export const AI_ERRORS = {
  // 1. Configuration and foundation
  CONFIG_INVALID: define("AI-1001_CONFIG_INVALID", 500, "La configuration du module est invalide.", "Corriger les champs listés, puis relancer `raiton ai doctor`."),
  CAPABILITY_DEPENDENCY_MISSING: define("AI-1002_CAPABILITY_DEPENDENCY_MISSING", 500, "Une capacité requise est désactivée ou absente.", "Activer la capacité manquante ou retirer la capacité dépendante."),
  SECRET_MISSING: define("AI-1003_SECRET_MISSING", 500, "Un secret ou une référence de secret est absent.", "Configurer le secret dans le vault ou le resolver local."),
  ADAPTER_INCOMPLETE: define("AI-1004_ADAPTER_INCOMPLETE", 500, "Un adaptateur ne couvre pas toutes les opérations requises.", "Implémenter les opérations listées ou choisir l'adaptateur de référence."),
  MIGRATION_PENDING: define("AI-1005_MIGRATION_PENDING", 503, "Une migration est en attente.", "Exécuter la migration en environnement contrôlé."),
  DUPLICATE_PACKAGE: define("AI-1006_DUPLICATE_PACKAGE", 500, "Deux copies du module ou du framework sont présentes.", "Dédupliquer les dépendances et reconstruire le graphe."),
  CONFIG_VERSION_UNSUPPORTED: define("AI-1007_CONFIG_VERSION_UNSUPPORTED", 500, "La version de configuration n'est pas supportée.", "Suivre le guide de migration."),
  PROVIDER_CONFIG_INVALID: define("AI-1008_PROVIDER_CONFIG_INVALID", 500, "La configuration d'un fournisseur est invalide.", "Vérifier le type, l'URL, la région et les capacités déclarées."),
  CAPABILITY_DISABLED: define("AI-1009_CAPABILITY_DISABLED", 404, "La capacité demandée est désactivée sur cette surface.", "Activer la capacité dans la configuration ou retirer l'appel."),

  // 2. Providers and models
  PROVIDER_UNAVAILABLE: define("AI-2001_PROVIDER_UNAVAILABLE", 503, "Le fournisseur est indisponible.", "Réessayer, vérifier la santé ou activer un fallback.", true),
  PROVIDER_TIMEOUT: define("AI-2002_PROVIDER_TIMEOUT", 504, "Le fournisseur n'a pas répondu dans le délai imparti.", "Réessayer avec un timeout ou un modèle de repli.", true),
  PROVIDER_RATE_LIMITED: define("AI-2003_PROVIDER_RATE_LIMITED", 429, "La limite de débit du fournisseur est atteinte.", "Respecter `Retry-After` ou basculer sur un autre fournisseur.", true),
  PROVIDER_AUTH_FAILED: define("AI-2004_PROVIDER_AUTH_FAILED", 502, "L'authentification fournisseur a échoué.", "Vérifier la clé, sa rotation et ses droits."),
  PROVIDER_CONTENT_FILTERED: define("AI-2005_PROVIDER_CONTENT_FILTERED", 422, "Le fournisseur a filtré le contenu.", "Modifier la requête ou la politique de modération."),
  PROVIDER_BAD_RESPONSE: define("AI-2006_PROVIDER_BAD_RESPONSE", 502, "La réponse fournisseur est invalide ou inattendue.", "Vérifier le contrat de l'adaptateur et les logs masqués.", true),
  MODEL_NOT_FOUND: define("AI-2007_MODEL_NOT_FOUND", 404, "Le modèle demandé n'existe pas dans le catalogue.", "Vérifier le nom, l'alias ou rafraîchir le catalogue."),
  CONTEXT_WINDOW_EXCEEDED: define("AI-2008_CONTEXT_WINDOW_EXCEEDED", 413, "La requête dépasse la fenêtre de contexte du modèle.", "Réduire l'entrée ou choisir un modèle à contexte plus large."),
  MODEL_RETIRED: define("AI-2009_MODEL_RETIRED", 410, "Le modèle est retiré.", "Migrer vers le modèle de remplacement indiqué."),
  MODEL_CAPABILITY_UNSUPPORTED: define("AI-2010_MODEL_CAPABILITY_UNSUPPORTED", 422, "Le modèle ne supporte pas la capacité demandée.", "Choisir un modèle compatible ou activer un fallback autorisé."),
  RESIDENCY_BLOCKED: define("AI-2011_RESIDENCY_BLOCKED", 403, "La résidence ou l'allowlist interdit ce fournisseur.", "Choisir un fournisseur autorisé pour le tenant."),
  SSRF_BLOCKED: define("AI-2012_SSRF_BLOCKED", 403, "L'URL de sortie est bloquée par la politique réseau.", "Utiliser un fournisseur allowlisté."),
  PROVIDER_QUOTA_EXHAUSTED: define("AI-2013_PROVIDER_QUOTA_EXHAUSTED", 429, "Le quota fournisseur est épuisé.", "Basculer sur un autre fournisseur ou attendre le reset.", true),

  // 3. Routing
  ROUTE_NO_CANDIDATE: define("AI-3001_ROUTE_NO_CANDIDATE", 422, "Aucun modèle ne satisfait les contraintes.", "Assouplir les contraintes ou ajouter un fournisseur."),
  ROUTE_BUDGET_EXCEEDED: define("AI-3002_ROUTE_BUDGET_EXCEEDED", 402, "Le plafond de coût de la requête est dépassé.", "Réduire la requête ou choisir un modèle moins coûteux."),
  ROUTE_POLICY_INVALID: define("AI-3003_ROUTE_POLICY_INVALID", 500, "La politique de routage est invalide.", "Corriger les règles, les poids ou la chaîne de fallback."),
  ROUTE_FALLBACK_EXHAUSTED: define("AI-3004_ROUTE_FALLBACK_EXHAUSTED", 503, "Tous les fallbacks ont échoué.", "Vérifier la santé des fournisseurs et la politique.", true),
  ROUTE_DEGRADED: define("AI-3005_ROUTE_DEGRADED", 200, "La requête a été servie en mode dégradé.", "Vérifier la matrice de dégradation et l'audit."),
  ROUTE_RATE_LIMITED: define("AI-3006_ROUTE_RATE_LIMITED", 429, "La limite de débit de la gateway est atteinte.", "Respecter `Retry-After`.", true),

  // 4. Prompts, outputs, tools
  PROMPT_VARIABLE_INVALID: define("AI-4001_PROMPT_VARIABLE_INVALID", 422, "Une variable de prompt est manquante ou invalide.", "Corriger le schéma d'entrée ou la valeur fournie."),
  PROMPT_VERSION_NOT_FOUND: define("AI-4002_PROMPT_VERSION_NOT_FOUND", 404, "La version de prompt demandée est introuvable.", "Vérifier l'alias, le canal ou la version."),
  PROMPT_DEPRECATED: define("AI-4003_PROMPT_DEPRECATED", 200, "Le prompt est déprécié.", "Planifier la migration avant la date de retrait."),
  OUTPUT_SCHEMA_INVALID: define("AI-4004_OUTPUT_SCHEMA_INVALID", 422, "La sortie ne respecte pas le schéma attendu.", "Vérifier le prompt, le schéma ou la politique de réparation."),
  TOOL_SCHEMA_INVALID: define("AI-4005_TOOL_SCHEMA_INVALID", 422, "Le schéma d'outil est invalide ou non supporté.", "Corriger le schéma ou changer de modèle."),
  TOOL_CALL_INVALID: define("AI-4006_TOOL_CALL_INVALID", 422, "Le modèle a produit un appel d'outil invalide.", "Vérifier les arguments, le mode strict ou la réparation."),
  TOOL_NOT_SUPPORTED: define("AI-4007_TOOL_NOT_SUPPORTED", 422, "Le modèle ne supporte pas les outils.", "Choisir un modèle compatible."),
  PROMPT_RENDER_FAILED: define("AI-4008_PROMPT_RENDER_FAILED", 422, "Le rendu du prompt a échoué.", "Vérifier les variables, les partials et les rôles."),
  PROMPT_LINT_FAILED: define("AI-4009_PROMPT_LINT_FAILED", 422, "Le lint de prompt a échoué.", "Corriger les variables, le coût ou le risque d'injection."),

  // 5. Guardrails
  GUARDRAIL_BLOCKED: define("AI-5001_GUARDRAIL_BLOCKED", 422, "La requête ou la réponse a été bloquée par un guardrail.", "Modifier le contenu ou la politique."),
  GUARDRAIL_UNAVAILABLE: define("AI-5002_GUARDRAIL_UNAVAILABLE", 503, "Un guardrail critique est indisponible.", "Rétablir le guardrail ou attendre.", true),
  PII_DETECTED: define("AI-5003_PII_DETECTED", 422, "Des données personnelles ont été détectées.", "Masquer, tokeniser ou retirer les données."),
  INJECTION_DETECTED: define("AI-5004_INJECTION_DETECTED", 422, "Une tentative d'injection de prompt a été détectée.", "Isoler le contenu, vérifier la provenance et auditer."),
  MODERATION_BLOCKED: define("AI-5005_MODERATION_BLOCKED", 422, "Le contenu a été bloqué par la modération.", "Modifier le contenu ou la politique."),
  OUTPUT_UNSAFE: define("AI-5006_OUTPUT_UNSAFE", 422, "La sortie ne respecte pas la politique de sûreté.", "Vérifier le prompt ou la politique de sortie."),
  GUARDRAIL_TIMEOUT: define("AI-5007_GUARDRAIL_TIMEOUT", 504, "Le guardrail n'a pas répondu à temps.", "Vérifier la latence ou le mode de défaillance.", true),

  // 6. Quotas, cost, idempotency
  QUOTA_EXCEEDED: define("AI-6001_QUOTA_EXCEEDED", 429, "Un quota est atteint.", "Attendre le reset ou augmenter le quota."),
  BUDGET_EXCEEDED: define("AI-6002_BUDGET_EXCEEDED", 402, "Le budget d'usage du tenant est atteint.", "Augmenter le budget ou réduire la consommation."),
  BILLING_UNAVAILABLE: define("AI-6003_BILLING_UNAVAILABLE", 503, "Le registre d'usage ou la réservation est indisponible.", "Rétablir le stockage ou réessayer.", true),
  IDEMPOTENCY_CONFLICT: define("AI-6004_IDEMPOTENCY_CONFLICT", 409, "La clé d'idempotence est déjà utilisée avec une autre charge utile.", "Utiliser une nouvelle clé ou la charge utile d'origine."),
  PRICE_NOT_FOUND: define("AI-6005_PRICE_NOT_FOUND", 500, "Aucun prix n'est disponible pour ce modèle et cette date.", "Mettre à jour le `PriceBook`."),
  RECONCILIATION_MISMATCH: define("AI-6006_RECONCILIATION_MISMATCH", 500, "L'usage réconcilié diverge au-delà de la tolérance.", "Investiguer l'écart et corriger la source."),
  CURRENCY_UNSUPPORTED: define("AI-6007_CURRENCY_UNSUPPORTED", 422, "La devise demandée n'est pas supportée.", "Choisir une devise supportée ou configurer un taux."),

  // 7. Cache
  CACHE_CORRUPTED: define("AI-7001_CACHE_CORRUPTED", 500, "Une entrée de cache est corrompue.", "Purger l'entrée et vérifier l'intégrité."),
  CACHE_TENANT_MISMATCH: define("AI-7002_CACHE_TENANT_MISMATCH", 403, "Une entrée de cache ne correspond pas au tenant.", "Purger et auditer ; ne jamais servir l'entrée."),
  CACHE_UNAVAILABLE: define("AI-7003_CACHE_UNAVAILABLE", 503, "Le cache est indisponible.", "Continuer sans cache ou rétablir le service.", true),
  CACHE_POISONING_SUSPECTED: define("AI-7004_CACHE_POISONING_SUSPECTED", 500, "Une entrée de cache est suspecte.", "Purger, auditer et renforcer l'intégrité."),
  CACHE_BYPASSED: define("AI-7005_CACHE_BYPASSED", 200, "Le cache a été contourné par politique.", "Vérifier la politique de sensibilité."),

  // 8. Evals and experiments
  EVAL_REGRESSION: define("AI-8001_EVAL_REGRESSION", 422, "Une régression d'évaluation est détectée.", "Corriger le prompt ou le modèle, puis relancer."),
  EVAL_INCONCLUSIVE: define("AI-8002_EVAL_INCONCLUSIVE", 422, "L'évaluation n'est pas statistiquement concluante.", "Augmenter l'échantillon ou réduire la variance.", true),
  EVAL_BUDGET_EXCEEDED: define("AI-8003_EVAL_BUDGET_EXCEEDED", 402, "Le budget de l'évaluation est dépassé.", "Réduire le dataset ou augmenter le budget."),
  JUDGE_UNCALIBRATED: define("AI-8004_JUDGE_UNCALIBRATED", 422, "Le juge LLM n'est pas calibré.", "Calibrer avec un échantillon humain."),
  EXPERIMENT_STOPPED: define("AI-8005_EXPERIMENT_STOPPED", 200, "Une expérience a été arrêtée par garde-fou.", "Inspecter la raison et l'exposition."),

  // 9. Security and governance
  TENANT_INVALID: define("AI-9001_TENANT_INVALID", 403, "Le tenant est absent, inconnu ou étranger.", "Vérifier le contexte d'authentification."),
  SCOPE_DENIED: define("AI-9002_SCOPE_DENIED", 403, "Le scope requis est absent.", "Accorder le scope ou utiliser un autre principal."),
  RESIDENCY_POLICY_BLOCKED: define("AI-9003_RESIDENCY_BLOCKED", 403, "La politique de résidence interdit l'opération.", "Choisir une région ou un fournisseur autorisé."),
  BYOK_REVOKED: define("AI-9004_BYOK_REVOKED", 403, "La clé BYOK du tenant est révoquée.", "Renouveler la clé ou contacter le tenant."),
  KILL_SWITCH_ACTIVE: define("AI-9005_KILL_SWITCH_ACTIVE", 503, "Un arrêt d'urgence est actif.", "Attendre la levée ou contacter l'opérateur."),
  ABUSE_DETECTED: define("AI-9006_ABUSE_DETECTED", 429, "Un comportement abusif est détecté.", "Vérifier la clé, le quota et le pattern."),
  RETENTION_POLICY_BLOCKED: define("AI-9007_RETENTION_POLICY_BLOCKED", 403, "La politique de rétention interdit l'opération.", "Vérifier la classification et la base légale."),
  DSR_FAILED: define("AI-9008_DSR_FAILED", 500, "L'export ou la suppression DSR a échoué.", "Réessayer et vérifier les copies.", true),

  // 10. Streaming
  STREAM_DISCONNECTED: define("AI-9101_STREAM_DISCONNECTED", 499, "Le flux a été interrompu.", "Reprendre avec `Last-Event-ID` ou relancer.", true),
  STREAM_CANCELLED: define("AI-9102_STREAM_CANCELLED", 499, "Le flux a été annulé.", "Aucune action si l'annulation est volontaire."),
  STREAM_BACKPRESSURE: define("AI-9103_STREAM_BACKPRESSURE", 429, "Le consommateur est trop lent.", "Ralentir, augmenter le buffer ou relancer.", true),
  STREAM_GUARDRAIL_TERMINATED: define("AI-9104_STREAM_GUARDRAIL_TERMINATED", 422, "Le flux a été terminé par un guardrail.", "Vérifier le contenu et la politique."),
  STREAM_TIMEOUT: define("AI-9105_STREAM_TIMEOUT", 504, "Le flux a dépassé le délai.", "Relancer ou augmenter le timeout.", true),

  // 11. Compatibility and migration
  MIGRATION_REQUIRED: define("AI-9201_MIGRATION_REQUIRED", 503, "Une migration est requise.", "Exécuter la migration documentée."),
  VERSION_INCOMPATIBLE: define("AI-9202_VERSION_INCOMPATIBLE", 500, "La version du module ou du framework est incompatible.", "Appliquer le guide de migration."),
  CONTRACT_BREAKING: define("AI-9203_CONTRACT_BREAKING", 500, "Un contrat public a changé de façon incompatible.", "Utiliser le codemod ou la version majeure adaptée."),
  DEPRECATED_API: define("AI-9204_DEPRECATED_API", 200, "L'API utilisée est dépréciée.", "Planifier la migration avant le retrait."),
} as const

export type AiErrorCode = (typeof AI_ERRORS)[keyof typeof AI_ERRORS]["code"]

export class AiError extends Error {
  public readonly code: string
  public readonly status: number
  public readonly retryable: boolean
  public readonly remediation: string
  public readonly details?: Record<string, unknown>
  public readonly docsUrl: string

  constructor(
    definition: AiErrorDefinition | string,
    details?: Record<string, unknown>,
    message?: string,
  ) {
    const resolved = typeof definition === "string"
      ? Object.values(AI_ERRORS).find(error => error.code === definition) ?? AI_ERRORS.CONFIG_INVALID
      : definition
    super(message ?? resolved.message)
    this.name = "AiError"
    this.code = resolved.code
    this.status = resolved.status
    this.retryable = resolved.retryable
    this.remediation = resolved.remediation
    this.details = details
    this.docsUrl = resolved.docsUrl
  }

  toJSON(): Record<string, unknown> {
    return {
      error: true,
      code: this.code,
      status: this.status,
      message: this.message,
      retryable: this.retryable,
      remediation: this.remediation,
      ...(this.details ? {details: this.details} : {}),
      docsUrl: this.docsUrl,
    }
  }
}

export function isAiError(error: unknown): error is AiError {
  return error instanceof AiError
    || Boolean(error && typeof error === "object" && (error as any).name === "AiError" && typeof (error as any).code === "string")
}

export function errorFor(code: string): AiErrorDefinition {
  return Object.values(AI_ERRORS).find(error => error.code === code) ?? AI_ERRORS.CONFIG_INVALID
}
