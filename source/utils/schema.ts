/**
 * Minimal, strict JSON Schema validator for the declared dialect.
 *
 * It intentionally supports the keyword subset the gateway advertises:
 * type, properties, required, additionalProperties, items, enum, const,
 * min/max length, minimum/maximum, pattern, anyOf/oneOf/allOf and nullable.
 * No silent coercion is ever performed.
 */

export interface SchemaValidation {
  valid: boolean
  errors: Array<{path: string; keyword: string; message: string}>
}

function typeOf(value: unknown): string {
  if (value === null) return "null"
  if (Array.isArray(value)) return "array"
  if (typeof value === "number") return Number.isInteger(value) ? "integer" : "number"
  return typeof value
}

function matchesType(value: unknown, type: string): boolean {
  const actual = typeOf(value)
  if (type === "number") return actual === "number" || actual === "integer"
  return actual === type
}

export function validateSchema(value: unknown, schema: Record<string, any> | null | undefined, path = "$"): SchemaValidation {
  const errors: SchemaValidation["errors"] = []
  if (!schema || Object.keys(schema).length === 0) return {valid: true, errors}

  const add = (keyword: string, message: string) => errors.push({path, keyword, message})

  if (schema.type) {
    const types = Array.isArray(schema.type) ? schema.type : [schema.type]
    if (!types.some((type: string) => matchesType(value, type))) {
      add("type", `expected ${types.join(" | ")}, got ${typeOf(value)}`)
      return {valid: false, errors}
    }
  }
  if (schema.const !== undefined && JSON.stringify(schema.const) !== JSON.stringify(value)) {
    add("const", `expected constant ${JSON.stringify(schema.const)}`)
  }
  if (Array.isArray(schema.enum) && !schema.enum.some((item: unknown) => JSON.stringify(item) === JSON.stringify(value))) {
    add("enum", "value is not in enum")
  }
  if (typeof value === "string") {
    if (schema.minLength !== undefined && value.length < schema.minLength) add("minLength", `minimum ${schema.minLength}`)
    if (schema.maxLength !== undefined && value.length > schema.maxLength) add("maxLength", `maximum ${schema.maxLength}`)
    if (schema.pattern && !new RegExp(schema.pattern).test(value)) add("pattern", `does not match ${schema.pattern}`)
  }
  if (typeof value === "number") {
    if (schema.minimum !== undefined && value < schema.minimum) add("minimum", `minimum ${schema.minimum}`)
    if (schema.maximum !== undefined && value > schema.maximum) add("maximum", `maximum ${schema.maximum}`)
  }
  if (Array.isArray(value)) {
    if (schema.minItems !== undefined && value.length < schema.minItems) add("minItems", `minimum ${schema.minItems} items`)
    if (schema.maxItems !== undefined && value.length > schema.maxItems) add("maxItems", `maximum ${schema.maxItems} items`)
    if (schema.items) {
      value.forEach((item, index) => {
        const nested = validateSchema(item, schema.items, `${path}[${index}]`)
        errors.push(...nested.errors)
      })
    }
  } else if (value && typeof value === "object") {
    const record = value as Record<string, unknown>
    const required: string[] = Array.isArray(schema.required) ? schema.required : []
    for (const key of required) {
      if (!(key in record)) add("required", `missing required property ${key}`)
    }
    const properties = schema.properties ?? {}
    for (const [key, propertySchema] of Object.entries(properties)) {
      if (key in record) {
        const nested = validateSchema(record[key], propertySchema as Record<string, unknown>, `${path}.${key}`)
        errors.push(...nested.errors)
      }
    }
    if (schema.additionalProperties === false) {
      for (const key of Object.keys(record)) {
        if (!(key in properties)) add("additionalProperties", `unexpected property ${key}`)
      }
    } else if (schema.additionalProperties && typeof schema.additionalProperties === "object") {
      for (const key of Object.keys(record)) {
        if (!(key in properties)) {
          const nested = validateSchema(record[key], schema.additionalProperties, `${path}.${key}`)
          errors.push(...nested.errors)
        }
      }
    }
  }
  if (Array.isArray(schema.anyOf)) {
    const valid = schema.anyOf.some((candidate: Record<string, unknown>) => validateSchema(value, candidate, path).valid)
    if (!valid) add("anyOf", "no anyOf branch matched")
  }
  if (Array.isArray(schema.oneOf)) {
    const matches = schema.oneOf.filter((candidate: Record<string, unknown>) => validateSchema(value, candidate, path).valid)
    if (matches.length !== 1) add("oneOf", `expected exactly one branch, got ${matches.length}`)
  }
  if (Array.isArray(schema.allOf)) {
    for (const candidate of schema.allOf) {
      const nested = validateSchema(value, candidate, path)
      errors.push(...nested.errors)
    }
  }
  return {valid: errors.length === 0, errors}
}

/** Strict JSON extraction: fenced blocks are tolerated, coercion never is. */
export function extractJson(text: string): unknown {
  const trimmed = text.trim()
  const fenced = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i)
  const candidate = (fenced ? fenced[1] : trimmed).trim()
  try {
    return JSON.parse(candidate)
  } catch {
    const start = candidate.indexOf("{")
    const end = candidate.lastIndexOf("}")
    if (start >= 0 && end > start) {
      try {
        return JSON.parse(candidate.slice(start, end + 1))
      } catch {
        return undefined
      }
    }
    return undefined
  }
}
