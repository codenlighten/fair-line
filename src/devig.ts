// Removing the bookmaker's margin ("de-vigging") from one complete market.
//
// A market's implied probabilities q_i = 1/d_i sum to S = 1 + margin. Each method
// below maps q to fair probabilities p that sum to 1. They differ in how the
// margin is assumed to be spread over the outcomes:
//
//   multiplicative  p_i = q_i / S                      (in proportion to q_i)
//   additive        p_i = q_i - (S - 1) / n            (equally; can go negative)
//   power           p_i = q_i^k, k chosen so sum = 1   (more on long shots)
//   shin            Shin (1993): margin from a share z of insider money
//
// Shin's model: q_i^2 / S = z p_i + (1 - z) p_i^2, so for a given z
//   p_i = (sqrt(z^2 + 4 (1 - z) q_i^2 / S) - z) / (2 (1 - z)),
// and z is the value in [0, 1) that makes the p_i sum to 1.

import { impliedProbability } from './odds.ts'

export type Method = 'multiplicative' | 'additive' | 'power' | 'shin'
export const METHODS: readonly Method[] = ['multiplicative', 'additive', 'power', 'shin']

export interface Devigged {
  method: Method
  /** Fair probabilities, in the order of the input prices; they sum to 1. */
  probabilities: number[]
  /** The bookmaker's margin, S - 1. */
  margin: number
  /** power: the exponent k. shin: the insider share z. Otherwise undefined. */
  parameter?: number
}

export class DevigError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'DevigError'
  }
}

export function isMethod(s: string): s is Method {
  return (METHODS as readonly string[]).includes(s)
}

/**
 * Finds x in [lo, hi] with f(x) = 0 for a monotone f. Refuses, rather than
 * returning a wrong answer, when the interval doesn't bracket a root.
 */
function bisect(f: (x: number) => number, lo: number, hi: number): number {
  let flo = f(lo)
  const fhi = f(hi)
  if (flo === 0) return lo
  if (fhi === 0) return hi
  if (Math.sign(flo) === Math.sign(fhi) || !Number.isFinite(flo) || !Number.isFinite(fhi)) {
    throw new DevigError('the solver could not bracket a solution for this market')
  }
  for (let i = 0; i < 200; i++) {
    const mid = (lo + hi) / 2
    const fm = f(mid)
    if (fm === 0 || hi - lo <= Number.EPSILON * Math.max(1, Math.abs(mid))) return mid
    if (Math.sign(fm) === Math.sign(flo)) {
      lo = mid
      flo = fm
    } else {
      hi = mid
    }
  }
  return (lo + hi) / 2
}

/** Every result is checked before it is returned: the probabilities must be positive and sum to 1. */
function checked(r: Devigged): Devigged {
  const total = r.probabilities.reduce((a, b) => a + b, 0)
  if (!(Math.abs(total - 1) <= 1e-9) || r.probabilities.some((p) => !(p > 0 && p < 1))) {
    throw new DevigError(`${r.method} did not converge for this market (sum ${total})`)
  }
  return r
}

export function devig(decimals: readonly number[], method: Method = 'shin'): Devigged {
  if (decimals.length < 2) throw new DevigError('a market needs at least two outcomes')
  const q = decimals.map(impliedProbability)
  const S = q.reduce((a, b) => a + b, 0)
  const margin = S - 1
  const n = q.length

  switch (method) {
    case 'multiplicative':
      return checked({ method, margin, probabilities: q.map((x) => x / S) })

    case 'additive': {
      const p = q.map((x) => x - margin / n)
      if (p.some((x) => x <= 0)) {
        throw new DevigError('additive removal gives a non-positive probability for a long shot in this market')
      }
      return checked({ method, margin, probabilities: p })
    }

    case 'power': {
      // sum(q_i^k) falls as k rises (each q_i < 1); it is n at k = 0. Widen the
      // upper end until it brackets the root (prices near 1 need a large k).
      const f = (k: number) => q.reduce((acc, x) => acc + x ** k, 0) - 1
      let hi = 2
      while (f(hi) > 0 && hi < 1e7) hi *= 2
      const k = bisect(f, 1e-9, hi)
      return checked({ method, margin, parameter: k, probabilities: q.map((x) => x ** k) })
    }

    case 'shin': {
      if (margin <= 0) {
        throw new DevigError('Shin needs a positive margin; this market has none')
      }
      // The same root as (sqrt(z^2 + 4(1-z)x^2/S) - z) / (2(1-z)), written without the
      // cancellation that loses precision for long shots and for z near 1.
      const pAt = (z: number) =>
        q.map((x) => {
          const a = (x * x) / S
          return (2 * a) / (Math.sqrt(z * z + 4 * (1 - z) * a) + z)
        })
      // At z = 0 the sum is sqrt(S) > 1; as z -> 1 it tends to sum(q^2)/S < 1.
      const f = (z: number) => pAt(z).reduce((a, b) => a + b, 0) - 1
      const z = bisect(f, 0, 1 - 1e-12)
      return checked({ method, margin, parameter: z, probabilities: pAt(z) })
    }
  }
}
