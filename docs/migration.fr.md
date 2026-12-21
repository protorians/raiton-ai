[English](./migration.md) | **Français**

# Guide de migration — remplacer un SDK fournisseur par `@raiton/ai`

Ce guide fait correspondre les appels courants des SDK au contrat de la passerelle. L'objectif
est de retirer le code spécifique aux fournisseurs des services applicatifs tout en conservant
le routage, les coûts, les garde-fous, l'idempotence et l'isolation des tenants.

## 1. Avant / après

### SDK OpenAI

```ts
// avant
import OpenAI from "openai"
const client = new OpenAI({apiKey: process.env.OPENAI_API_KEY})
const completion = await client.chat.completions.create({
  model: "gpt-4o-mini",
  messages: [{role: "user", content: "Bonjour"}],
})
```

```ts
// après
import {AiRuntime} from "@raiton/ai"

const ai = AiRuntime.require()
const result = await ai.gateway.chat(
  {prompt: "Bonjour", model: "gpt-4o-mini"},
  {tenantId, principalId, idempotencyKey},
)
console.log(result.content, result.cost, result.route?.reason)
```

### SDK Anthropic

```ts
// avant
const message = await anthropic.messages.create({
  model: "claude-3-5-sonnet-20241022",
  max_tokens: 1024,
  messages: [{role: "user", content: "Bonjour"}],
})
```

```ts
// après
const result = await ai.gateway.chat({
  prompt: "Bonjour",
  provider: "anthropic",
  model: "claude-3-5-sonnet",
  maxTokens: 1024,
})
```

Le fournisseur est choisi par la politique de routage. Ne passez `provider` que lorsque l'appel
est volontairement épinglé ; sinon, le routeur applique les contraintes de coût, latence,
qualité, résidence et repli.

### HTTP brut

Remplacez l'appel `fetch` par `ai.gateway.chat`, `ai.gateway.embed` ou `ai.gateway.rerank`.
La passerelle prend en charge l'authentification, les timeouts, les retries, `Retry-After`,
le disjoncteur, l'usage et l'attribution des coûts.

## 2. Correspondance des champs

| Champ SDK | Champ passerelle |
|---|---|
| `model` | `model` (nom ou alias : `fast`, `cheap`, `smart`, `local`, `eu`) |
| `messages` | `messages` ou `prompt` |
| `temperature`, `max_tokens`, `top_p`, `stop`, `seed` | mêmes noms (`maxTokens`, `topP`) |
| `tools`, `tool_choice` | `tools`, `toolChoice` |
| `response_format` | `responseSchema` |
| `stream: true` | `ai.gateway.chatStream` |
| `user` | `principalId` dans `AiContext` |
| `metadata` | `correlationId` / événements |

L'usage fournisseur fait foi pour la facturation. Les estimations locales de jetons sont
étiquetées et servent uniquement au routage, aux réservations et aux contrôles préalables.

## 3. Tenant et identité

Ne transmettez jamais un tenant fourni par le client. Dans les handlers HTTP, utilisez
`requestContext(req)` ; le tenant provient du principal authentifié. En mode multi-tenant,
un appel sans tenant résolu est refusé (fail-closed).

```ts
import {requestContext} from "@raiton/ai"

const ctx = requestContext(req) // tenantId, principalId, scopes, idempotencyKey
await ai.gateway.chat(body, ctx)
```

## 4. Idempotence

Les appels facturables doivent porter une clé d'idempotence :

```ts
await ai.gateway.chat({prompt, idempotencyKey: "order-42-summary"})
```

- Même clé + même charge utile → même résultat, facturé une seule fois.
- Même clé + charge utile différente → `AI-6004_IDEMPOTENCY_CONFLICT` (409).
- Un appel en échec libère la clé pour permettre un nouvel essai.

Activez `usage.requireIdempotency: true` pour refuser les appels sans clé.

## 5. Erreurs

Chaque erreur publique possède un code stable, un statut HTTP, un indicateur de retry, une
remédiation et une URL de documentation. Ne branchez pas sur les messages fournisseurs ;
branchez sur le code.

```ts
import {AiError, isAiError} from "@raiton/ai"

try {
  await ai.gateway.chat(input, ctx)
} catch (error) {
  if (isAiError(error) && error.code === "AI-6001_QUOTA_EXCEEDED") {
    // afficher la remédiation de quota
  }
}
```

Voir [`docs/errors.fr.md`](./errors.fr.md) et [`docs/errors.md`](./errors.md).

## 6. Outils

La passerelle renvoie des valeurs `ToolCall` validées et ne les exécute jamais. La boucle
d'agent appartient à `@raiton/agents`.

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
  // exécuter dans @raiton/agents, puis renvoyer un ToolResult
}
```

## 7. Streaming

```ts
const stream = await ai.gateway.chatStream({prompt: "Bonjour"}, ctx)
for await (const event of stream.events) {
  if (event.type === "delta") process.stdout.write(String(event.data.content))
}
// Relecture : ai.streams.replay(stream.sessionId, lastEventId)
// Annulation : ai.streams.cancel(stream.sessionId)
```

## 8. Persistance

- Utilisez l'adaptateur mémoire pour les tests et le parcours de référence.
- Générez les artefacts ORM avec `raiton ai generate --orm prisma` (ou `drizzle`, `typeorm`,
  `kysely`, `sequelize`, `generic`).
- L'`adapter.ts` généré est un `AiAdapter` complet ; il accepte un client Prisma, une source de
  données TypeORM, une instance Sequelize ou un objet hôte exposant `repository(entity)` et
  `transaction(work)`.
- Les migrations sont additives. Désactiver une capacité retire les routes et les commandes,
  mais ne supprime jamais les données existantes.

## 9. Configuration

`raiton ai init --preset <fake|openai|anthropic|google|mistral|azure|bedrock|ollama|multi>`
écrit `raiton-ai.config.json`, le plugin, l'exemple de prompt, le jeu d'évaluation et le
manifeste de persistance. Les secrets sont référencés par nom de variable d'environnement,
jamais stockés dans le fichier.

Bedrock utilise AWS SigV4. Fournissez `AWS_ACCESS_KEY_ID`, `AWS_SECRET_ACCESS_KEY` et
éventuellement `AWS_SESSION_TOKEN` (ou un `SecretResolver`) ; l'adaptateur échoue en mode
fail-closed si les identifiants manquent.

## 10. Checklist

- [ ] Retirer les imports de SDK fournisseurs des services applicatifs.
- [ ] Résoudre le tenant côté serveur ; refuser les champs tenant fournis par le client.
- [ ] Ajouter une clé d'idempotence à chaque appel facturable.
- [ ] Faire correspondre les paramètres spécifiques fournisseur au contrat passerelle.
- [ ] Remplacer la gestion d'erreurs fournisseur par les codes stables `AI-*`.
- [ ] Déplacer l'exécution des outils dans `@raiton/agents` ; ne garder que `ToolCall` côté consommateur de la passerelle.
- [ ] Passer le streaming à `chatStream` et persister l'identifiant de session pour la relecture.
- [ ] Générer et appliquer les artefacts ORM.
- [ ] Exécuter `bun test tests` et `bun run typecheck` ; puis `raiton ai doctor`.
