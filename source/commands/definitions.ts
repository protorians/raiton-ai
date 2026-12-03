import {RaitonCommand} from "raiton/core"
import type {Command} from "commander"
import {AiCliService, type CliResult} from "../cli/service.ts"

function emit(result: CliResult, options: Record<string, any> = {}): void {
  if (result.streamed && !options.json && !options.ci) {
    process.exitCode = result.code
    return
  }
  if (result.data !== undefined) {
    if (options.json || options.ci) {
      process.stdout.write(JSON.stringify({code: result.code, ...((result.data && typeof result.data === "object") ? result.data as object : {result: result.data})}) + "\n")
    } else if (result.message) {
      process.stdout.write(`${result.message}\n`)
    } else if (typeof result.data === "string") {
      process.stdout.write(`${result.data}\n`)
    } else {
      process.stdout.write(JSON.stringify(result.data, null, 2) + "\n")
    }
  } else if (result.message) {
    if (options.json || options.ci) process.stdout.write(JSON.stringify({code: result.code, message: result.message}) + "\n")
    else process.stdout.write(`${result.message}\n`)
  }
  process.exitCode = result.code
}

export abstract class AiDomainCommand extends RaitonCommand {
  protected readonly service: AiCliService

  constructor(cli: Command, workdir: string, appdir = "") {
    super(cli, workdir, appdir)
    this.service = new AiCliService(workdir)
  }

  protected get aiParent(): Command {
    const existing = this.cli.commands.find(command => command.name() === "ai")
    if (existing) return existing
    return this.cli
      .command("ai")
      .description("Gateway IA multi-fournisseurs (@raiton/ai)")
  }

  protected define(parent: Command, name: string, description: string, configure: (command: Command) => void): Command {
    const existing = parent.commands.find(command => command.name() === name)
    if (existing) return existing
    const command = parent.command(name).description(description)
    configure(command)
    return command
  }

  protected options(command: any): Record<string, any> {
    if (command && typeof command.opts === "function") return command.opts()
    return command && typeof command === "object" ? command : {}
  }

  protected async done(result: CliResult | Promise<CliResult>, options: Record<string, any> = {}): Promise<void> {
    emit(await result, options)
  }
}

export default class AiCommand extends AiDomainCommand {
  readonly name = "ai"
  readonly description = "Gateway IA multi-fournisseurs (@raiton/ai)"
  readonly version = "0.1.0"

  register(): void {
    const ai = this.aiParent

    this.define(ai, "init", "Initialise @raiton/ai dans une application Raiton", command => {
      command
        .option("--preset <preset>", "fake, openai, anthropic, google, mistral, azure, bedrock, ollama, multi", "fake")
        .option("--capabilities <liste>", "Capacités séparées par des virgules")
        .option("--adapter <nom>", "Adaptateur (memory)")
        .option("--orm <orm>", "prisma, drizzle, typeorm, kysely, sequelize")
        .option("--dialect <dialect>", "postgres, mysql, sqlite")
        .option("--dry-run", "Aucune écriture")
        .option("--yes", "Mode non interactif")
        .option("--force", "Remplace la configuration existante")
        .option("--json", "Sortie JSON")
        .action((cmd: Command) => this.done(this.service.init(this.options(cmd)), this.options(cmd)))
    })

    this.define(ai, "doctor", "Diagnostique la configuration, les dépendances et les fournisseurs", command => {
      command.option("--json", "Sortie JSON").option("--ci", "Sortie CI").option("--fix", "Corrige les problèmes réparables")
        .action((cmd: Command) => this.done(this.service.doctor(this.options(cmd)), this.options(cmd)))
    })

    this.define(ai, "generate", "Génère contrats, migration, manifeste et exemples", command => {
      command.option("--orm <orm>", "prisma, drizzle, typeorm, kysely, sequelize, generic")
        .option("--dialect <dialect>", "postgres, mysql, sqlite")
        .option("--entity <name>", "Limiter à une entité canonique")
        .option("--artifacts <liste>", "schema, model, repository, adapter, migration…")
        .option("--out <dir>", "Répertoire de sortie")
        .option("--dry-run").option("--json")
        .action((cmd: Command) => this.done(this.service.generate(this.options(cmd)), this.options(cmd)))
    })

    this.define(ai, "add", "Active une ou plusieurs capacités", command => {
      command.argument("[capabilities...]").option("--dry-run").option("--json")
        .action((capabilities: string[], cmd: Command) => this.done(this.service.add(capabilities, this.options(cmd)), this.options(cmd)))
    })

    this.define(ai, "remove", "Désactive une ou plusieurs capacités", command => {
      command.argument("[capabilities...]").option("--dry-run").option("--keep-data").option("--json")
        .action((capabilities: string[], cmd: Command) => this.done(this.service.remove(capabilities, this.options(cmd)), this.options(cmd)))
    })

    this.define(ai, "capabilities", "Liste les capacités", command => {
      command.option("--json").action((cmd: Command) => this.done(this.service.capabilities(this.options(cmd)), this.options(cmd)))
    })

    this.define(ai, "providers", "Liste, teste et diagnostique les fournisseurs", command => {
      command.option("--json").action((cmd: Command) => this.done(this.service.providers(this.options(cmd)), this.options(cmd)))
    })

    this.define(ai, "models", "Liste, synchronise et explique les modèles", command => {
      command.option("--provider <provider>").option("--capability <capability>").option("--json")
        .action((cmd: Command) => this.done(this.service.models(this.options(cmd)), this.options(cmd)))
    })

    this.define(ai, "prices", "Inspecte le PriceBook", command => {
      command.option("--json").action((cmd: Command) => this.done(this.service.prices(this.options(cmd)), this.options(cmd)))
    })

    this.define(ai, "chat", "Exécute une complétion", command => {
      command.argument("[text]")
        .option("--provider <provider>").option("--model <model>").option("--temperature <n>").option("--max-tokens <n>")
        .option("--tools <json>").option("--tenant <id>").option("--cache").option("--stream").option("--explain")
        .option("--dry-run").option("--idempotency-key <key>").option("--json")
        .action((text: string, cmd: Command) => this.done(this.service.chat({...this.options(cmd), text}), this.options(cmd)))
    })

    this.define(ai, "embed", "Produit des embeddings", command => {
      command.argument("[text]").option("--provider <provider>").option("--model <model>").option("--tenant <id>").option("--cache").option("--json")
        .action((text: string, cmd: Command) => this.done(this.service.embed({...this.options(cmd), text}), this.options(cmd)))
    })

    this.define(ai, "rerank", "Reranke des passages", command => {
      command.argument("[query]").option("--query <query>").option("--document <document...>").option("--documents <json>")
        .option("--provider <provider>").option("--model <model>").option("--top-n <n>").option("--tenant <id>").option("--json")
        .action((query: string, cmd: Command) => this.done(this.service.rerank({...this.options(cmd), query: this.options(cmd).query ?? query}), this.options(cmd)))
    })

    this.define(ai, "transcribe", "Transcrit un fichier audio", command => {
      command.option("--url <url>").option("--base64 <data>").option("--storage-ref <ref>").option("--language <lang>")
        .option("--timestamps").option("--provider <provider>").option("--model <model>").option("--tenant <id>").option("--json")
        .action((cmd: Command) => this.done(this.service.transcribe(this.options(cmd)), this.options(cmd)))
    })

    this.define(ai, "speak", "Synthétise une voix", command => {
      command.argument("[text]").option("--voice <voice>").option("--format <format>").option("--provider <provider>").option("--model <model>").option("--tenant <id>").option("--json")
        .action((text: string, cmd: Command) => this.done(this.service.speak({...this.options(cmd), text}), this.options(cmd)))
    })

    this.define(ai, "image", "Génère ou édite une image", command => {
      command.option("--prompt <prompt>").option("--size <size>").option("--quality <quality>").option("--n <n>")
        .option("--provider <provider>").option("--model <model>").option("--tenant <id>").option("--json")
        .action((cmd: Command) => this.done(this.service.image(this.options(cmd)), this.options(cmd)))
    })

    this.define(ai, "cost", "Affiche l'usage et le coût", command => {
      command.option("--tenant <id>").option("--json").action((cmd: Command) => this.done(this.service.cost(this.options(cmd)), this.options(cmd)))
    })

    this.define(ai, "usage", "Liste ou exporte l'usage", command => {
      command.option("--tenant <id>").option("--model <model>").option("--provider <provider>").option("--from <date>").option("--to <date>")
        .option("--limit <n>").option("--offset <n>").option("--export").option("--format <format>").option("--json")
        .action((cmd: Command) => this.done(this.service.usage(this.options(cmd)), this.options(cmd)))
    })

    this.define(ai, "eval", "Exécute un dataset et produit un rapport", command => {
      command.option("--dataset <file>").option("--name <name>").option("--provider <provider>").option("--model <model>")
        .option("--scorers <liste>").option("--threshold <n>").option("--seed <n>").option("--budget <n>")
        .option("--baseline <runId>").option("--json")
        .action((cmd: Command) => this.done(this.service.eval(this.options(cmd)), this.options(cmd)))
    })

    this.define(ai, "experiment", "Gère les expériences A/B, canary et shadow", command => {
      const sub = command
      this.define(sub, "list", "Lister", child => child.option("--json").action((cmd: Command) => this.done(this.service.experiment("list", this.options(cmd)), this.options(cmd))))
      this.define(sub, "create", "Créer", child => child.option("--name <name>").option("--kind <kind>").option("--variants <json>").option("--control <model>").option("--treatment <model>").option("--stop-on <json>").option("--json")
        .action((cmd: Command) => this.done(this.service.experiment("create", this.options(cmd)), this.options(cmd))))
      this.define(sub, "start", "Démarrer", child => child.option("--name <name>").option("--json").action((cmd: Command) => this.done(this.service.experiment("start", this.options(cmd)), this.options(cmd))))
      this.define(sub, "stop", "Arrêter", child => child.option("--name <name>").option("--reason <reason>").option("--json").action((cmd: Command) => this.done(this.service.experiment("stop", this.options(cmd)), this.options(cmd))))
      this.define(sub, "assign", "Assigner", child => child.option("--name <name>").option("--principal <id>").option("--json").action((cmd: Command) => this.done(this.service.experiment("assign", this.options(cmd)), this.options(cmd))))
      command.action((cmd: Command) => this.done(this.service.experiment("list", this.options(cmd)), this.options(cmd)))
    })

    this.define(ai, "batch", "Gère les lots asynchrones", command => {
      this.define(command, "list", "Lister", child => child.option("--json").action((cmd: Command) => this.done(this.service.batch("list", this.options(cmd)), this.options(cmd))))
      this.define(command, "submit", "Soumettre", child => child.option("--name <name>").option("--model <model>").option("--provider <provider>").option("--items <json>").option("--idempotency-key <key>").option("--json")
        .action((cmd: Command) => this.done(this.service.batch("submit", this.options(cmd)), this.options(cmd))))
      this.define(command, "process", "Traiter", child => child.option("--id <id>").option("--json").action((cmd: Command) => this.done(this.service.batch("process", this.options(cmd)), this.options(cmd))))
      this.define(command, "cancel", "Annuler", child => child.option("--id <id>").option("--json").action((cmd: Command) => this.done(this.service.batch("cancel", this.options(cmd)), this.options(cmd))))
      this.define(command, "export", "Exporter", child => child.option("--id <id>").option("--json").action((cmd: Command) => this.done(this.service.batch("export", this.options(cmd)), this.options(cmd))))
      command.action((cmd: Command) => this.done(this.service.batch("list", this.options(cmd)), this.options(cmd)))
    })

    this.define(ai, "prompt", "Gère les prompts versionnés", command => {
      this.define(command, "list", "Lister", child => child.option("--name <name>").option("--json").action((cmd: Command) => this.done(this.service.prompt("list", this.options(cmd)), this.options(cmd))))
      this.define(command, "publish", "Publier", child => child.option("--file <file>").option("--reviewer <id>").option("--changelog <text>").option("--json")
        .action((cmd: Command) => this.done(this.service.prompt("publish", this.options(cmd)), this.options(cmd))))
      this.define(command, "activate", "Activer", child => child.option("--name <name>").option("--version <n>").option("--reviewer <id>").option("--json")
        .action((cmd: Command) => this.done(this.service.prompt("activate", this.options(cmd)), this.options(cmd))))
      this.define(command, "deprecate", "Déprécier", child => child.option("--name <name>").option("--retire-at <date>").option("--json")
        .action((cmd: Command) => this.done(this.service.prompt("deprecate", this.options(cmd)), this.options(cmd))))
      this.define(command, "rollback", "Rollbacker", child => child.option("--name <name>").option("--version <n>").option("--json")
        .action((cmd: Command) => this.done(this.service.prompt("rollback", this.options(cmd)), this.options(cmd))))
      this.define(command, "diff", "Comparer deux versions", child => child.option("--name <name>").option("--from <n>").option("--to <n>").option("--json")
        .action((cmd: Command) => this.done(this.service.prompt("diff", this.options(cmd)), this.options(cmd))))
      this.define(command, "lint", "Linter un prompt", child => child.option("--file <file>").option("--json")
        .action((cmd: Command) => this.done(this.service.prompt("lint", this.options(cmd)), this.options(cmd))))
      command.action((cmd: Command) => this.done(this.service.prompt("list", this.options(cmd)), this.options(cmd)))
    })

    this.define(ai, "cache", "Inspecte et purge le cache", command => {
      this.define(command, "stats", "Statistiques", child => child.option("--json").action((cmd: Command) => this.done(this.service.cache("stats", this.options(cmd)), this.options(cmd))))
      this.define(command, "purge", "Purger", child => child.option("--tenant <id>").option("--model <model>").option("--prompt-version <v>").option("--yes").option("--json")
        .action((cmd: Command) => this.done(this.service.cache("purge", this.options(cmd)), this.options(cmd))))
      command.action((cmd: Command) => this.done(this.service.cache("stats", this.options(cmd)), this.options(cmd)))
    })

    this.define(ai, "route", "Explique ou simule une décision de routage", command => {
      command.option("--capability <capability>").option("--provider <provider>").option("--model <model>").option("--prompt <text>").option("--tenant <id>").option("--json")
        .action((cmd: Command) => this.done(this.service.route("explain", this.options(cmd)), this.options(cmd)))
    })

    this.define(ai, "policy", "Inspecte et valide les politiques", command => {
      this.define(command, "list", "Lister", child => child.option("--json").action((cmd: Command) => this.done(this.service.policy("list", this.options(cmd)), this.options(cmd))))
      this.define(command, "validate", "Valider", child => child.option("--json").action((cmd: Command) => this.done(this.service.policy("validate", this.options(cmd)), this.options(cmd))))
      this.define(command, "kill-switch", "Activer un arrêt d'urgence", child => child.option("--scope <scope>").option("--target <target>").option("--reason <reason>").option("--yes").option("--json")
        .action((cmd: Command) => this.done(this.service.policy("kill-switch", this.options(cmd)), this.options(cmd))))
      command.action((cmd: Command) => this.done(this.service.policy("list", this.options(cmd)), this.options(cmd)))
    })

    this.define(ai, "compat", "Teste l'endpoint compatible OpenAI", command => {
      this.define(command, "test", "Tester", child => child.option("--model <model>").option("--text <text>").option("--tenant <id>").option("--json")
        .action((cmd: Command) => this.done(this.service.compat("test", this.options(cmd)), this.options(cmd))))
      this.define(command, "models", "Lister", child => child.option("--json").action((cmd: Command) => this.done(this.service.compat("models", this.options(cmd)), this.options(cmd))))
      command.action((cmd: Command) => this.done(this.service.compat("test", this.options(cmd)), this.options(cmd)))
    })

    this.define(ai, "playground", "Lance un playground local de prompts", command => {
      command.option("--text <text>").option("--provider <provider>").option("--model <model>").option("--tenant <id>").option("--json")
        .action((cmd: Command) => this.done(this.service.playground(this.options(cmd)), this.options(cmd)))
    })

    this.define(ai, "upgrade", "Compare la version et propose les étapes", command => {
      command.option("--check").option("--apply").option("--dry-run").option("--to <version>").option("--json")
        .action((cmd: Command) => this.done(this.service.upgrade(this.options(cmd)), this.options(cmd)))
    })

    ai.action((cmd: Command) => this.done(this.service.doctor(this.options(cmd)), this.options(cmd)))
  }
}

export {AiCommand}
