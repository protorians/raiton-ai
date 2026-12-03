import fs from "node:fs"
import path from "node:path"
import crypto from "node:crypto"
import {
  CANONICAL_ENTITIES,
  GENERATOR_VERSION,
  MODEL_VERSION,
  type CanonicalEntity,
  type CanonicalField,
  type EntityScope,
  type FieldType,
} from "./model.ts"
import {normalizeCapability, resolveCapabilities} from "../config.ts"
import type {CapabilityId, CapabilityInput} from "../types.ts"

export const MANIFEST_FILE = "raiton-ai.persistence.json"
const GENERATED_START = "/* @raiton-ai-generated:start */"
const GENERATED_END = "/* @raiton-ai-generated:end */"
const EXTENSION_START = "// @raiton-ai-extension:start"
const EXTENSION_END = "// @raiton-ai-extension:end"

export type EntityArtifact =
  | "adapter" | "schema" | "model" | "entity" | "repository" | "mapper" | "factory"
  | "migration" | "controller" | "policy" | "strategy" | "verifier" | "plugin"
  | "command" | "event" | "subscriber" | "resource" | "dto"

export interface GenerationOptions {
  workdir?: string
  orm?: "prisma" | "drizzle" | "typeorm" | "kysely" | "sequelize" | "generic"
  dialect?: "postgres" | "mysql" | "sqlite"
  entity?: string
  artifacts?: EntityArtifact[]
  capabilities?: CapabilityInput[]
  mode?: "create" | "update"
  out?: string
  tablePrefix?: string
}

export interface GeneratedFilePlan {
  path: string
  entity: string
  artifact: EntityArtifact
  content: string
  hash: string
}

export interface GenerationPlan {
  schemaVersion: number
  generatorVersion: string
  orm: NonNullable<GenerationOptions["orm"]>
  dialect: NonNullable<GenerationOptions["dialect"]>
  entities: string[]
  files: GeneratedFilePlan[]
}

export interface PersistenceManifest {
  schemaVersion: number
  generatorVersion: string
  orm: GenerationOptions["orm"]
  dialect: GenerationOptions["dialect"]
  tablePrefix: string
  capabilities: string[]
  entities: Array<{name: string; table: string; artifacts: EntityArtifact[]; files: Array<{path: string; hash: string}>}>
  generatedAt: string
}

export interface ManifestReadResult {
  manifest: PersistenceManifest | null
  error?: string
}

export const DEFAULT_ARTIFACTS: EntityArtifact[] = ["schema", "model", "repository", "migration", "adapter"]
export const ENTITY_ARTIFACTS: EntityArtifact[] = [
  "schema", "model", "entity", "repository", "mapper", "factory", "migration", "adapter",
  "controller", "policy", "strategy", "verifier", "plugin", "command", "event", "subscriber", "resource", "dto",
]

function hash(content: string): string {
  return `sha256:${crypto.createHash("sha256").update(content).digest("hex")}`
}

function snake(value: string): string {
  return value.replace(/([a-z0-9])([A-Z])/g, "$1_$2").replace(/[^a-zA-Z0-9]+/g, "_").toLowerCase()
}

function pascal(value: string): string {
  return value.split(/[^a-zA-Z0-9]+/).filter(Boolean).map(part => part.charAt(0).toUpperCase() + part.slice(1)).join("")
}

function tsType(field: CanonicalField): string {
  const base = field.type === "uuid" || field.type === "string" || field.type === "text" || field.type === "timestamp" || field.type === "enum"
    ? "string" : field.type === "number" ? "number" : field.type === "boolean" ? "boolean" : "unknown"
  return field.nullable ? `${base} | null` : base
}

function sqlType(field: CanonicalField, dialect: GenerationOptions["dialect"]): string {
  const map: Record<string, Record<string, string>> = {
    uuid: {postgres: "uuid", mysql: "char(36)", sqlite: "text"},
    string: {postgres: "varchar(255)", mysql: "varchar(255)", sqlite: "text"},
    text: {postgres: "text", mysql: "text", sqlite: "text"},
    number: {postgres: "numeric(20,8)", mysql: "decimal(20,8)", sqlite: "numeric"},
    boolean: {postgres: "boolean", mysql: "boolean", sqlite: "integer"},
    timestamp: {postgres: "timestamptz", mysql: "datetime(3)", sqlite: "text"},
    json: {postgres: "jsonb", mysql: "json", sqlite: "text"},
    enum: {postgres: "varchar(64)", mysql: "varchar(64)", sqlite: "text"},
  }
  return map[field.type]?.[dialect ?? "postgres"] ?? "text"
}

function header(entity: CanonicalEntity, artifact: EntityArtifact, options: GenerationOptions): string {
  return [
    "/**",
    " * @raiton-ai-generated",
    ` * artifact: ${artifact}`,
    ` * entity: ${entity.name}`,
    ` * capability: ${entity.capability}`,
    ` * orm: ${options.orm ?? "generic"}`,
    ` * dialect: ${options.dialect ?? "postgres"}`,
    ` * schema-version: ${MODEL_VERSION}`,
    ` * generator-version: ${GENERATOR_VERSION}`,
    " * Do not edit inside the generated block.",
    " * The @raiton-ai-extension zone is preserved across regenerations.",
    " */",
  ].join("\n")
}

function extensionZone(): string {
  return [EXTENSION_START, "// Ajoutez ici vos méthodes, hooks et adaptateurs. Cette zone est conservée.", EXTENSION_END].join("\n")
}

function wrapped(entity: CanonicalEntity, artifact: EntityArtifact, options: GenerationOptions, body: string): string {
  return `${header(entity, artifact, options)}\n${GENERATED_START}\n${body}\n${GENERATED_END}\n\n${extensionZone()}\n`
}

function schema(entity: CanonicalEntity, options: GenerationOptions): string {
  const table = `${options.tablePrefix ?? "ai_"}${entity.table.replace(/^ai_/, "")}`
  const columns = entity.fields.map(field => {
    const parts = [`  ${field.name} ${sqlType(field, options.dialect)}`]
    if (!field.nullable && field.name === "id") parts.push("primary key")
    if (field.unique && field.name !== "id") parts.push("unique")
    if (field.default !== undefined) parts.push(`default ${typeof field.default === "string" ? `'${field.default}'` : field.default}`)
    return parts.join(" ")
  })
  return `-- ${entity.name} (${entity.capability}${entity.appendOnly ? ", append-only" : ""})
create table if not exists ${table} (
${columns.join(",\n")}
);
${entity.indexes.map(index => `create index if not exists ${snake(index)} on ${table} (${index});`).join("\n")}`
}

function model(entity: CanonicalEntity): string {
  return [
    `export interface ${entity.name} {`,
    ...entity.fields.map(field => `  ${snakeToCamel(field.name)}${field.nullable ? "?" : ""}: ${tsType(field)}`),
    "}",
  ].join("\n")
}

function snakeToCamel(value: string): string {
  return value.replace(/_([a-z0-9])/g, (_match, letter) => letter.toUpperCase())
}

function repository(entity: CanonicalEntity): string {
  return `import type {Repository} from "@raiton/ai"
import type {${entity.name}} from "./${entity.table}.model.ts"

export type ${entity.name}Repository = Repository<${entity.name}>

export function create${entity.name}Repository(db: any): ${entity.name}Repository {
  const table = "${entity.table}"
  return {
    async findById(id) { return db.select(table, {id}) },
    async findOne(where) { return db.findOne(table, where) },
    async findMany(where = {}, query = {}) { return db.findMany(table, where, query) },
    async count(where = {}) { return db.count(table, where) },
    async create(data) { return db.insert(table, data) },
    async update(id, patch) { return db.update(table, id, patch) },
    async delete(id) { return db.delete(table, id) },
  }
}`
}

function migration(entity: CanonicalEntity, options: GenerationOptions): string {
  return `export const migration = ${JSON.stringify({
    entity: entity.name,
    table: `${options.tablePrefix ?? "ai_"}${entity.table.replace(/^ai_/, "")}`,
    additive: true,
    destructive: false,
    scope: entity.scope,
    appendOnly: Boolean(entity.appendOnly),
  }, null, 2)}`
}

function mapper(entity: CanonicalEntity): string {
  return `import type {${entity.name}} from "./${entity.table}.model.ts"

export function map${entity.name}(row: any): ${entity.name} {
  return row as ${entity.name}
}

export function toRow${entity.name}(value: Partial<${entity.name}>): Record<string, unknown> {
  return {...value}
}`
}

function factory(entity: CanonicalEntity): string {
  return `import type {${entity.name}} from "./${entity.table}.model.ts"

export function make${entity.name}(overrides: Partial<${entity.name}> = {}): ${entity.name} {
  return {id: crypto.randomUUID(), createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(), ...overrides} as ${entity.name}
}`
}

function adapter(entity: CanonicalEntity, options: GenerationOptions): string {
  return `import {create${entity.name}Repository} from "./${entity.table}.repository.ts"

export class ${entity.name}Adapter {
  readonly name = "${options.orm ?? "generic"}"
  readonly ${snakeToCamel(entity.name)}: ReturnType<typeof create${entity.name}Repository>

  constructor(db: any) {
    this.${snakeToCamel(entity.name)} = create${entity.name}Repository(db)
  }

  async transaction<T>(work: () => Promise<T>): Promise<T> {
    return work()
  }
}`
}

function genericArtifact(entity: CanonicalEntity, artifact: EntityArtifact, options: GenerationOptions): string {
  if (artifact === "schema") return schema(entity, options)
  if (artifact === "model" || artifact === "entity" || artifact === "dto") return model(entity)
  if (artifact === "repository") return repository(entity)
  if (artifact === "migration") return migration(entity, options)
  if (artifact === "mapper") return mapper(entity)
  if (artifact === "factory") return factory(entity)
  if (artifact === "adapter") return adapter(entity, options)
  return `export const ${artifact} = ${JSON.stringify({entity: entity.name, artifact, generated: true}, null, 2)}`
}

export function artifactPath(entity: CanonicalEntity, artifact: EntityArtifact, options: GenerationOptions): string {
  const base = options.out ?? path.join(options.workdir ?? ".", "source", "ai", "persistence", options.orm ?? "generic")
  const ext = artifact === "schema" ? "sql" : "ts"
  return path.join(base, `${entity.table}.${artifact}.${ext}`)
}

export function selectEntities(options: GenerationOptions): CanonicalEntity[] {
  const capabilities = resolveCapabilities(options.capabilities ?? [])
  const selected = new Set<CapabilityId>(capabilities)
  return CANONICAL_ENTITIES.filter(entity => {
    if (options.entity && entity.name !== options.entity) return false
    return entity.capability === "foundation" || selected.has(entity.capability)
  })
}

export function buildPlan(options: GenerationOptions): GenerationPlan {
  const entities = selectEntities(options)
  const artifacts = options.artifacts?.length ? options.artifacts : DEFAULT_ARTIFACTS
  const files: GeneratedFilePlan[] = []
  for (const entity of entities) {
    for (const artifact of artifacts) {
      const content = wrapped(entity, artifact, options, genericArtifact(entity, artifact, options))
      files.push({path: path.relative(options.workdir ?? ".", artifactPath(entity, artifact, options)), entity: entity.name, artifact, content, hash: hash(content)})
    }
  }
  return {
    schemaVersion: MODEL_VERSION,
    generatorVersion: GENERATOR_VERSION,
    orm: options.orm ?? "generic",
    dialect: options.dialect ?? "postgres",
    entities: entities.map(entity => entity.name),
    files,
  }
}

export interface ApplyPlanResult {
  applied: Array<{path: string; hash: string}>
  skipped: Array<{path: string; reason: string}>
}

export function applyPlan(options: GenerationOptions, plan: GenerationPlan, dryRun = false): ApplyPlanResult {
  const applied: ApplyPlanResult["applied"] = []
  const skipped: ApplyPlanResult["skipped"] = []
  const byEntity = new Map<string, Array<{path: string; hash: string; artifact: EntityArtifact}>>()
  for (const file of plan.files) {
    const target = path.join(options.workdir ?? ".", file.path)
    if (dryRun) {
      applied.push({path: file.path, hash: file.hash})
      continue
    }
    fs.mkdirSync(path.dirname(target), {recursive: true})
    if (fs.existsSync(target)) {
      const existing = fs.readFileSync(target, "utf-8")
      if (options.mode === "update" && existing.includes(GENERATED_START)) {
        const updated = existing.replace(
          new RegExp(`${escape(GENERATED_START)}[\\s\\S]*?${escape(GENERATED_END)}`),
          `${GENERATED_START}\n${extractGenerated(file.content) ?? ""}\n${GENERATED_END}`,
        )
        fs.writeFileSync(target, updated, "utf-8")
        applied.push({path: file.path, hash: hash(updated)})
      } else if (!existing.includes("@raiton-ai-generated")) {
        skipped.push({path: file.path, reason: "existing-unmanaged-file"})
      } else {
        applied.push({path: file.path, hash: file.hash})
      }
    } else {
      fs.writeFileSync(target, file.content, "utf-8")
      applied.push({path: file.path, hash: file.hash})
    }
    const entry = byEntity.get(file.entity) ?? []
    entry.push({path: file.path, hash: file.hash, artifact: file.artifact})
    byEntity.set(file.entity, entry)
  }
  if (!dryRun) {
    const manifest: PersistenceManifest = {
      schemaVersion: MODEL_VERSION,
      generatorVersion: GENERATOR_VERSION,
      orm: plan.orm,
      dialect: plan.dialect,
      tablePrefix: options.tablePrefix ?? "ai_",
      capabilities: resolveCapabilities(options.capabilities ?? []),
      entities: plan.entities.map(name => {
        const entity = CANONICAL_ENTITIES.find(candidate => candidate.name === name)!
        return {
          name,
          table: entity.table,
          artifacts: [...new Set((byEntity.get(name) ?? []).map(file => file.artifact))],
          files: (byEntity.get(name) ?? []).map(file => ({path: file.path, hash: file.hash})),
        }
      }),
      generatedAt: new Date().toISOString(),
    }
    fs.writeFileSync(path.join(options.workdir ?? ".", MANIFEST_FILE), JSON.stringify(manifest, null, 2) + "\n", "utf-8")
  }
  return {applied, skipped}
}

function escape(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")
}

export function extractGenerated(content: string): string | null {
  const start = content.indexOf(GENERATED_START)
  const end = content.indexOf(GENERATED_END)
  if (start < 0 || end < 0) return null
  return content.slice(start + GENERATED_START.length, end).trim()
}

export function extractExtension(content: string): string {
  const start = content.indexOf(EXTENSION_START)
  const end = content.indexOf(EXTENSION_END)
  if (start < 0 || end < 0) return ""
  return content.slice(start + EXTENSION_START.length, end).trim()
}

export function readManifest(workdir: string, file = MANIFEST_FILE): ManifestReadResult {
  const target = path.join(workdir, file)
  if (!fs.existsSync(target)) return {manifest: null, error: "manifest-missing"}
  try {
    return {manifest: JSON.parse(fs.readFileSync(target, "utf-8")) as PersistenceManifest}
  } catch (error: any) {
    return {manifest: null, error: String(error?.message ?? error)}
  }
}

export function checkAgainstManifest(workdir: string, plan: GenerationPlan): Array<{path: string; status: "missing" | "modified" | "ok"}> {
  return plan.files.map(file => {
    const target = path.join(workdir, file.path)
    if (!fs.existsSync(target)) return {path: file.path, status: "missing" as const}
    const content = fs.readFileSync(target, "utf-8")
    const generated = extractGenerated(content)
    if (!generated) return {path: file.path, status: "modified" as const}
    return {path: file.path, status: generated === extractGenerated(file.content) ? "ok" as const : "modified" as const}
  })
}

export function generationCatalog(capabilities: CapabilityInput[], capability?: CapabilityInput): Array<{
  capability: CapabilityId
  entities: Array<{name: string; table: string; artifacts: EntityArtifact[]; dependencies: string[]}>
}> {
  const selected = resolveCapabilities(capabilities)
  const filter = capability ? normalizeCapability(capability) : null
  const groups = new Map<CapabilityId, Array<{name: string; table: string; artifacts: EntityArtifact[]; dependencies: string[]}>>()
  for (const entity of CANONICAL_ENTITIES) {
    if (!selected.includes(entity.capability) && entity.capability !== "foundation") continue
    if (filter && entity.capability !== filter) continue
    const group = groups.get(entity.capability) ?? []
    group.push({name: entity.name, table: entity.table, artifacts: DEFAULT_ARTIFACTS, dependencies: entity.dependencies})
    groups.set(entity.capability, group)
  }
  return [...groups.entries()].map(([id, entities]) => ({capability: id, entities}))
}

export type {EntityScope, FieldType}
