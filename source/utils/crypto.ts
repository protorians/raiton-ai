import crypto from "node:crypto"

export function sha256(value: string): string {
  return crypto.createHash("sha256").update(value).digest("hex")
}

export function hashJson(value: unknown): string {
  return `sha256:${sha256(canonicalJson(value))}`
}

export function hmac(value: string, secret: string): string {
  return `hmac-sha256:${crypto.createHmac("sha256", secret).update(value).digest("hex")}`
}

export function randomId(prefix = ""): string {
  const id = crypto.randomUUID()
  return prefix ? `${prefix}_${id}` : id
}

export function shortId(): string {
  return crypto.randomBytes(8).toString("hex")
}

/** Deterministic 0..1 hash used for stable A/B assignment. */
export function stableBucket(key: string, bucketCount = 100): number {
  const digest = crypto.createHash("sha256").update(key).digest()
  const value = digest.readUInt32BE(0)
  return value % bucketCount
}

export function timingSafeEqual(left: string, right: string): boolean {
  const a = Buffer.from(left)
  const b = Buffer.from(right)
  if (a.length !== b.length) return false
  return crypto.timingSafeEqual(a, b)
}

export function canonicalJson(value: unknown): string {
  const normalize = (input: unknown): unknown => {
    if (input === null || typeof input !== "object") return input
    if (Array.isArray(input)) return input.map(normalize)
    const record = input as Record<string, unknown>
    return Object.keys(record)
      .sort()
      .reduce<Record<string, unknown>>((result, key) => {
        if (record[key] !== undefined) result[key] = normalize(record[key])
        return result
      }, {})
  }
  return JSON.stringify(normalize(value))
}
