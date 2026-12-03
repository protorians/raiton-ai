/**
 * Small, dependency-free token estimator. Provider usage is always the source
 * of truth for billing; local estimates are labelled and only used for routing,
 * budgets and pre-flight checks (NFR-014).
 */
const TOKEN_PATTERN = /[\p{L}\p{N}_]+|[^\s\p{L}\p{N}_]/gu

export function estimateTokens(text: string): number {
  if (!text) return 0
  const matches = text.match(TOKEN_PATTERN)
  if (!matches) return 0
  // ~4 characters per token is a conservative fallback for Latin scripts.
  return Math.max(matches.length, Math.ceil(text.length / 4))
}

export function estimateMessagesTokens(messages: Array<{role: string; content: string; name?: string}>): number {
  // Every message carries a small role/format overhead.
  return messages.reduce((total, message) => total + estimateTokens(message.content) + 4, 2)
}

export function estimateCost(inputTokens: number, outputTokens: number, inputPrice: number, outputPrice: number): number {
  return (inputTokens * inputPrice) + (outputTokens * outputPrice)
}

export function roundAmount(value: number, digits = 8): number {
  const factor = 10 ** digits
  return Math.round(value * factor) / factor
}
