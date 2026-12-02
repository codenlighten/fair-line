import assert from 'node:assert/strict'
import { execFileSync, spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { test } from 'node:test'

const cli = fileURLToPath(new URL('../src/cli.ts', import.meta.url))
const fixture = fileURLToPath(new URL('./fixtures/events.json', import.meta.url))
const env = { ...process.env, ODDS_API_KEY: '' }
const run = (...args: string[]) => execFileSync(process.execPath, [cli, ...args], { encoding: 'utf8', env })

test('convert accepts decimal, American and fractional prices', () => {
  assert.match(run('convert', '2.5'), /american\s+\+150[\s\S]*fractional\s+3\/2[\s\S]*implied\s+40\.00%/)
  assert.match(run('convert', '-200'), /decimal\s+1\.500/)
  assert.match(run('convert', '5/2'), /decimal\s+3\.500/)
  assert.match(run('convert', '-110'), /decimal\s+1\.909[\s\S]*american\s+-110/)
})

test('devig prints every method', () => {
  const out = run('devig', '1.25', '4.5', '15')
  for (const m of ['multiplicative', 'additive', 'power', 'shin']) assert.match(out, new RegExp(`^${m}`, 'm'))
  assert.match(out, /margin\s+8\.89%/)
})

test('cost needs no key and makes no call', () => {
  assert.match(run('cost', '--markets', 'h2h,spreads,totals', '--regions', 'us,uk'), /^6 credit\(s\)/)
})

test('board from a fixture, as text and as JSON', () => {
  assert.match(run('board', '--fixture', fixture), /Ridgeview Owls at Harbor City Gulls {2}· {2}h2h/)
  const rows = JSON.parse(run('board', '--fixture', fixture, '--json', '--method', 'power')) as { method: string }[]
  assert.equal(rows.length, 4)
  assert.ok(rows.every((r) => r.method === 'power'))
  const h2h = JSON.parse(run('board', '--fixture', fixture, '--json', '--markets', 'h2h')) as { market: string }[]
  assert.deepEqual([...new Set(h2h.map((r) => r.market))], ['h2h'])
})

test('errors are short and exit non-zero; a live call without a key says what to set', () => {
  const bad = spawnSync(process.execPath, [cli, 'board', '--sport', 'basketball_example'], { encoding: 'utf8', env })
  assert.equal(bad.status, 1)
  assert.match(bad.stderr, /ODDS_API_KEY/)
  const method = spawnSync(process.execPath, [cli, 'board', '--fixture', fixture, '--method', 'magic'], { encoding: 'utf8', env })
  assert.equal(method.status, 1)
  assert.match(method.stderr, /unknown method magic/)
  const interval = spawnSync(process.execPath, [cli, 'serve', '--fixture', fixture, '--interval', '5'], { encoding: 'utf8', env })
  assert.equal(interval.status, 1)
  assert.match(interval.stderr, /at least 60/)
})
