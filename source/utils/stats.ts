/** Deterministic statistics used by the evaluation gate. */

export function mean(values: number[]): number {
  if (values.length === 0) return 0
  return values.reduce((total, value) => total + value, 0) / values.length
}

export function quantile(values: number[], q: number): number {
  if (values.length === 0) return 0
  const sorted = [...values].sort((a, b) => a - b)
  const position = (sorted.length - 1) * q
  const lower = Math.floor(position)
  const upper = Math.ceil(position)
  if (lower === upper) return sorted[lower]
  return sorted[lower] + (sorted[upper] - sorted[lower]) * (position - lower)
}

export function standardDeviation(values: number[]): number {
  if (values.length < 2) return 0
  const average = mean(values)
  return Math.sqrt(values.reduce((total, value) => total + (value - average) ** 2, 0) / (values.length - 1))
}

/** Seedable PRNG (mulberry32) so bootstrap intervals are reproducible. */
export function seededRandom(seed: number): () => number {
  let state = seed >>> 0
  return () => {
    state |= 0
    state = (state + 0x6d2b79f5) | 0
    let t = Math.imul(state ^ (state >>> 15), 1 | state)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

export function bootstrapConfidenceInterval(
  values: number[],
  options: {seed?: number; samples?: number; confidence?: number} = {},
): [number, number] {
  if (values.length === 0) return [0, 0]
  const seed = options.seed ?? 42
  const samples = options.samples ?? 2_000
  const confidence = options.confidence ?? 0.95
  const random = seededRandom(seed)
  const means: number[] = []
  for (let sample = 0; sample < samples; sample += 1) {
    let total = 0
    for (let index = 0; index < values.length; index += 1) {
      total += values[Math.floor(random() * values.length)]
    }
    means.push(total / values.length)
  }
  const alpha = (1 - confidence) / 2
  return [quantile(means, alpha), quantile(means, 1 - alpha)]
}

/** Two-proportion z-test approximation used for regression gates. */
export function proportionalSignificance(control: number, treatment: number, sampleSize: number): {z: number; significant: boolean} {
  if (sampleSize <= 0) return {z: 0, significant: false}
  const pooled = (control + treatment) / (2 * sampleSize)
  const standardError = Math.sqrt(pooled * (1 - pooled) * (2 / sampleSize)) || 1
  const z = Math.abs(treatment - control) / standardError
  return {z, significant: z >= 1.96}
}
