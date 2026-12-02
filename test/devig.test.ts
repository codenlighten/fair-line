import assert from 'node:assert/strict'
import { test } from 'node:test'
import { devig, DevigError, METHODS } from '../src/devig.ts'

const close = (a: number, b: number, eps = 1e-9) => Math.abs(a - b) <= eps
const sum = (xs: number[]) => xs.reduce((a, b) => a + b, 0)

// A small seeded generator (mulberry32), so the property tests are repeatable.
function rng(seed: number): () => number {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

function randomFair(r: () => number, n: number): number[] {
  const w = Array.from({ length: n }, () => 0.05 + r())
  const s = sum(w)
  return w.map((x) => x / s)
}

test('a fair market (no margin) comes back unchanged by every method that accepts it', () => {
  const p = [0.5, 0.3, 0.2]
  const prices = p.map((x) => 1 / x)
  for (const m of METHODS) {
    if (m === 'shin') {
      assert.throws(() => devig(prices, m), DevigError) // Shin needs a positive margin
      continue
    }
    const r = devig(prices, m)
    assert.ok(close(r.margin, 0, 1e-12), m)
    r.probabilities.forEach((x, i) => assert.ok(close(x, p[i]!, 1e-9), `${m} outcome ${i}`))
  }
})

test('two equal prices give 50/50 by every method', () => {
  for (const m of METHODS) {
    const r = devig([1.91, 1.91], m)
    assert.ok(close(r.probabilities[0]!, 0.5) && close(r.probabilities[1]!, 0.5), m)
  }
})

test('property: every method sums to 1, stays in (0,1) and keeps the order of the prices', () => {
  const r = rng(20261202)
  let checked = 0
  for (let i = 0; i < 500; i++) {
    const n = 2 + Math.floor(r() * 5)
    const fair = randomFair(r, n)
    const margin = 0.01 + r() * 0.12
    const prices = fair.map((p) => 1 / (p * (1 + margin))) // a proportional book with this margin
    for (const m of METHODS) {
      let out
      try {
        out = devig(prices, m)
      } catch (err) {
        assert.ok(err instanceof DevigError && m === 'additive', `${m} threw: ${(err as Error).message}`)
        continue
      }
      checked++
      assert.ok(close(sum(out.probabilities), 1, 1e-9), `${m} sum ${sum(out.probabilities)}`)
      for (const p of out.probabilities) assert.ok(p > 0 && p < 1)
      for (let a = 0; a < n; a++) {
        for (let b = 0; b < n; b++) {
          if (prices[a]! < prices[b]!) assert.ok(out.probabilities[a]! > out.probabilities[b]!, `${m} order`)
        }
      }
    }
  }
  assert.ok(checked > 1900)
})

test('power and Shin move probability away from long shots, compared with multiplicative', () => {
  const prices = [1.25, 4.5, 15] // favourite, middle, long shot
  const mult = devig(prices, 'multiplicative').probabilities
  for (const m of ['power', 'shin'] as const) {
    const p = devig(prices, m).probabilities
    assert.ok(p[2]! < mult[2]!, `${m} long shot`)
    assert.ok(p[0]! > mult[0]!, `${m} favourite`)
  }
})

test('Shin recovers the true probabilities and z from prices built with its own model', () => {
  const r = rng(7)
  for (let i = 0; i < 200; i++) {
    const n = 2 + Math.floor(r() * 6)
    const p = randomFair(r, n)
    const z = 0.001 + r() * 0.1
    // Shin's model: q_i = T * sqrt(z p_i + (1 - z) p_i^2), with T the sum of the square roots,
    // so that S = sum(q) = T^2 and q_i^2 / S = z p_i + (1 - z) p_i^2.
    const root = p.map((x) => Math.sqrt(z * x + (1 - z) * x * x))
    const T = sum(root)
    const prices = root.map((x) => 1 / (x * T))
    const out = devig(prices, 'shin')
    assert.ok(close(out.parameter!, z, 1e-9), `z ${out.parameter} vs ${z}`)
    out.probabilities.forEach((x, k) => assert.ok(close(x, p[k]!, 1e-9)))
  }
})

test('power recovers the true probabilities and k from prices built with its own model', () => {
  const r = rng(11)
  for (let i = 0; i < 200; i++) {
    const n = 2 + Math.floor(r() * 6)
    const p = randomFair(r, n)
    const k = 1.01 + r() * 0.2
    const prices = p.map((x) => 1 / x ** (1 / k))
    const out = devig(prices, 'power')
    assert.ok(close(out.parameter!, k, 1e-8), `k ${out.parameter} vs ${k}`)
    out.probabilities.forEach((x, j) => assert.ok(close(x, p[j]!, 1e-9)))
  }
})

test('for two outcomes, Shin and additive give the same probabilities', () => {
  const r = rng(3)
  for (let i = 0; i < 300; i++) {
    const p = randomFair(r, 2)
    const margin = 0.005 + r() * 0.1
    // An unbalanced margin, so the case is not trivially symmetric.
    const tilt = 0.3 + r() * 0.4
    const prices = [1 / (p[0]! + margin * tilt), 1 / (p[1]! + margin * (1 - tilt))]
    const a = devig(prices, 'additive').probabilities
    const s = devig(prices, 'shin').probabilities
    assert.ok(close(a[0]!, s[0]!, 1e-9) && close(a[1]!, s[1]!, 1e-9), `${a} vs ${s}`)
  }
})

test('additive refuses a market where a long shot would go to zero or below', () => {
  // q = [0.9, 0.2, 0.01]: margin 0.11, so the long shot's share 0.01 - 0.11/3 < 0.
  assert.throws(() => devig([1 / 0.9, 5, 100], 'additive'), DevigError)
})

test('extreme markets: power widens its search, every method stays exact or refuses', () => {
  const markets = [
    [1.0002, 3000], // a near-certainty: power needs a large k
    [1.001, 400, 900, 1200],
    [50, 50, 50, 50, 50, 50, 50, 50, 50, 50, 50, 50, 50, 50, 50, 50, 50, 50, 50, 1.01],
  ]
  for (const prices of markets) {
    for (const m of METHODS) {
      try {
        const r = devig(prices, m)
        assert.ok(close(sum(r.probabilities), 1, 1e-9), `${m} ${prices.length}`)
      } catch (err) {
        assert.ok(err instanceof DevigError, `${m}: ${(err as Error).message}`)
      }
    }
    assert.ok(close(sum(devig(prices, 'power').probabilities), 1, 1e-9))
    assert.ok(close(sum(devig(prices, 'shin').probabilities), 1, 1e-9))
  }
})

test('a one-outcome market is refused', () => {
  assert.throws(() => devig([1.5], 'multiplicative'), DevigError)
})
