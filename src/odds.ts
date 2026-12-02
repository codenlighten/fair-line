// Price formats and implied probability.
//
// Decimal odds are the internal form everywhere: a decimal price d pays d units
// (stake included) per unit staked, and its implied probability is 1 / d.

export function assertDecimal(d: number): void {
  if (!Number.isFinite(d) || d <= 1) {
    throw new RangeError(`decimal odds must be a finite number above 1, got ${d}`)
  }
}

export function americanToDecimal(american: number): number {
  if (!Number.isFinite(american) || Math.abs(american) < 100) {
    throw new RangeError(`American odds must be +100 or more, or -100 or less, got ${american}`)
  }
  return american > 0 ? 1 + american / 100 : 1 + 100 / -american
}

export function decimalToAmerican(decimal: number): number {
  assertDecimal(decimal)
  const a = decimal >= 2 ? (decimal - 1) * 100 : -100 / (decimal - 1)
  return Math.round(a)
}

export function formatAmerican(decimal: number): string {
  const a = decimalToAmerican(decimal)
  return a > 0 ? `+${a}` : String(a)
}

/** Parses "5/2" (or "5-2") into decimal odds: 1 + 5/2 = 3.5. */
export function fractionalToDecimal(fraction: string): number {
  const m = /^\s*(\d+)\s*[/-]\s*(\d+)\s*$/.exec(fraction)
  if (!m) throw new RangeError(`fractional odds look like "5/2", got "${fraction}"`)
  const num = Number(m[1])
  const den = Number(m[2])
  if (num === 0 || den === 0) throw new RangeError(`fractional odds need non-zero parts, got "${fraction}"`)
  return 1 + num / den
}

/**
 * The closest fraction num/den to (decimal - 1) with den <= maxDenominator,
 * found from the continued-fraction expansion (best rational approximation).
 */
export function decimalToFractional(decimal: number, maxDenominator = 100): string {
  assertDecimal(decimal)
  const x = decimal - 1
  let [h0, h1] = [0, 1] // numerators
  let [k0, k1] = [1, 0] // denominators
  let rest = x
  for (let i = 0; i < 64; i++) {
    const a = Math.floor(rest)
    const h2 = a * h1 + h0
    const k2 = a * k1 + k0
    if (k2 > maxDenominator) {
      // Best semiconvergent that still fits, if it beats the last convergent.
      const t = Math.floor((maxDenominator - k0) / k1)
      const hs = t * h1 + h0
      const ks = t * k1 + k0
      if (ks > 0 && Math.abs(hs / ks - x) < Math.abs(h1 / k1 - x)) {
        ;[h1, k1] = [hs, ks]
      }
      break
    }
    ;[h0, h1, k0, k1] = [h1, h2, k1, k2]
    const frac = rest - a
    if (frac < 1e-12) break
    rest = 1 / frac
  }
  return `${h1}/${k1}`
}

export function impliedProbability(decimal: number): number {
  assertDecimal(decimal)
  return 1 / decimal
}

export function probabilityToDecimal(p: number): number {
  if (!(p > 0 && p < 1)) throw new RangeError(`probability must be in (0, 1), got ${p}`)
  return 1 / p
}

/** The bookmaker's margin on a complete market: sum of implied probabilities minus 1. */
export function overround(decimals: readonly number[]): number {
  let sum = 0
  for (const d of decimals) sum += impliedProbability(d)
  return sum - 1
}
