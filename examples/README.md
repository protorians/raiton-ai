# @raiton/ai — exemples exécutables

Les exemples utilisent le paquet publié (`@raiton/ai`). Depuis ce dépôt, remplacez
l'import par `../source/index.ts` ou lancez `bun link`.

| Fichier | Sujet |
|---|---|
| `fake.ts` | Golden path hors ligne, chat, embedding et coût. |
| `openai.ts` | Preset OpenAI avec clé d'environnement. |
| `ollama.ts` | Modèle local via Ollama. |
| `multi.ts` | Deux fournisseurs, fallback et explication de routage. |
| `tools.ts` | Déclaration d'outil et récupération de `ToolCall` sans exécution. |
| `structured.ts` | Sortie structurée validée. |
| `rag-consumer.ts` | Consommation des embeddings et du rerank par un module RAG. |
| `prompt.ts` | Prompt versionné, lint et rendu typé. |

```bash
bun examples/fake.ts
```
