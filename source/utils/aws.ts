import crypto from "node:crypto"

/**
 * Minimal AWS Signature Version 4 signer used by the Bedrock adapter.
 * It signs the caller-provided headers plus `host`, `x-amz-date` and, unless
 * disabled, `x-amz-content-sha256`. No AWS SDK is imported.
 */
export interface AwsSigningInput {
  method: string
  url: URL
  headers?: Record<string, string>
  body?: string | Uint8Array
  region: string
  service: string
  accessKeyId: string
  secretAccessKey: string
  sessionToken?: string
  date?: Date
  includeContentSha256?: boolean
}

function sha256Hex(value: string | Uint8Array): string {
  return crypto.createHash("sha256").update(value).digest("hex")
}

function hmac(key: crypto.BinaryLike, value: string): Buffer {
  return crypto.createHmac("sha256", key).update(value, "utf8").digest()
}

/** RFC 3986 encoding required by AWS SigV4. */
function awsEncode(value: string): string {
  return encodeURIComponent(value).replace(/[!'()*]/g, character =>
    `%${character.charCodeAt(0).toString(16).toUpperCase()}`)
}

export function signAwsV4(input: AwsSigningInput): Record<string, string> {
  const date = input.date ?? new Date()
  const amzDate = date.toISOString().replace(/[:-]|\.\d{3}/g, "")
  const dateStamp = amzDate.slice(0, 8)
  const payloadHash = sha256Hex(input.body ?? "")

  const headers: Record<string, string> = {}
  for (const [name, value] of Object.entries(input.headers ?? {})) {
    headers[name.toLowerCase()] = String(value).trim().replace(/\s+/g, " ")
  }
  delete headers.authorization
  headers.host = input.url.host
  headers["x-amz-date"] = amzDate
  if (input.includeContentSha256 !== false) headers["x-amz-content-sha256"] = payloadHash
  if (input.sessionToken) headers["x-amz-security-token"] = input.sessionToken

  const signedHeaderNames = Object.keys(headers).sort()
  const canonicalHeaders = signedHeaderNames.map(name => `${name}:${headers[name]}\n`).join("")
  const signedHeaders = signedHeaderNames.join(";")
  const canonicalQuery = [...input.url.searchParams.entries()]
    .map(([name, value]) => [awsEncode(name), awsEncode(value)])
    .sort(([leftName, leftValue], [rightName, rightValue]) =>
      leftName.localeCompare(rightName) || leftValue.localeCompare(rightValue))
    .map(([name, value]) => `${name}=${value}`)
    .join("&")
  const canonicalRequest = [
    input.method.toUpperCase(),
    input.url.pathname || "/",
    canonicalQuery,
    canonicalHeaders,
    signedHeaders,
    payloadHash,
  ].join("\n")
  const credentialScope = `${dateStamp}/${input.region}/${input.service}/aws4_request`
  const stringToSign = [
    "AWS4-HMAC-SHA256",
    amzDate,
    credentialScope,
    sha256Hex(canonicalRequest),
  ].join("\n")
  const signingKey = hmac(
    hmac(hmac(hmac(`AWS4${input.secretAccessKey}`, dateStamp), input.region), input.service),
    "aws4_request",
  )
  const signature = hmac(signingKey, stringToSign).toString("hex")
  return {
    ...headers,
    authorization: `AWS4-HMAC-SHA256 Credential=${input.accessKeyId}/${credentialScope}, SignedHeaders=${signedHeaders}, Signature=${signature}`,
  }
}
