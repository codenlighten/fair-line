import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  americanToDecimal,
  decimalToAmerican,
  decimalToFractional,
  formatAmerican,
  fractionalToDecimal,
  impliedProbability,
  overround,
  probabilityToDecimal,
} from '../src/odds.ts'

test('American to decimal: known values', () => {
  assert.equal(americanToDecimal(150), 2.5)
  assert.equal(americanToDecimal(-200), 1.5)
  assert.equal(americanToDecimal(100), 2)
  assert.equal(americanToDecimal(-100), 2)
})

test('decimal to American: known values and sign', () => {
  assert.equal(decimalToAmerican(2.5), 150)
  assert.equal(decimalToAmerican(1.5), -200)
  assert.equal(decimalToAmerican(1.909), -110)
  assert.equal(formatAmerican(3), '+200')
  assert.equal(formatAmerican(1.25), '-400')
})

test('American round-trips through decimal', () => {
  for (let a = 100; a <= 2000; a += 5) {
    assert.equal(decimalToAmerican(americanToDecimal(a)), a)
    assert.equal(decimalToAmerican(americanToDecimal(-a)), a === 100 ? 100 : -a) // -100 and +100 are both even money
  }
})

test('fractional both ways', () => {
  assert.equal(fractionalToDecimal('5/2'), 3.5)
  assert.equal(fractionalToDecimal('1-4'), 1.25)
  assert.equal(decimalToFractional(2.5), '3/2')
  assert.equal(decimalToFractional(1.25), '1/4')
  assert.equal(decimalToFractional(11), '10/1')
  assert.equal(decimalToFractional(1.909), '10/11') // 0.909 is closest to 10/11 with a denominator up to 100
  assert.equal(decimalToFractional(1 + Math.PI, 10), '22/7')
})

test('implied probability and margin', () => {
  assert.equal(impliedProbability(4), 0.25)
  assert.equal(probabilityToDecimal(0.25), 4)
  assert.ok(Math.abs(overround([1.91, 1.91]) - 0.04712) < 1e-5)
})

test('invalid input is refused, not guessed', () => {
  assert.throws(() => americanToDecimal(50), RangeError)
  assert.throws(() => americanToDecimal(Number.NaN), RangeError)
  assert.throws(() => impliedProbability(1), RangeError)
  assert.throws(() => impliedProbability(0.5), RangeError)
  assert.throws(() => fractionalToDecimal('evens'), RangeError)
  assert.throws(() => fractionalToDecimal('0/1'), RangeError)
  assert.throws(() => probabilityToDecimal(1), RangeError)
})
