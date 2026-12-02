import assert from 'node:assert/strict'
import { test } from 'node:test'
import { OddsApiClient, OddsApiError, oddsCallCost, retryAfterSeconds } from '../src/client.ts'

const KEY = 'test-key-not-real'

interface Call {
  url: string
  headers: Record<string, string>
}

function fakeFetch(responses: (Response | Error)[]) {
  const calls: Call[] = []
  const fn = (async (input: string | URL | Request, init?: RequestInit) => {
    calls.push({ url: String(input), headers: (init?.headers ?? {}) as Record<string, string> })
    const next = responses.shift()
    if (!next) throw new Error('no more fake responses')
    if (next instanceof Error) throw next
    return next
  }) as typeof fetch
  return { fn, calls }
}

const json = (body: unknown, status = 200, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', ...headers } })

const quotaHeaders = { 'x-requests-remaining': '480', 'x-requests-used': '20', 'x-requests-last': '3' }

function client(responses: (Response | Error)[], extra: Partial<ConstructorParameters<typeof OddsApiClient>[0]> = {}) {
  const f = fakeFetch(responses)
  const sleeps: number[] = []
  const c = new OddsApiClient({
    apiKey: KEY,
    fetch: f.fn,
    sleep: async (ms) => {
      sleeps.push(ms)
    },
    random: () => 0.5,
    ...extra,
  })
  return { c, calls: f.calls, sleeps }
}

test('the documented cost: markets x regions, and every 10 bookmakers count as one region', () => {
  assert.equal(oddsCallCost({ regions: ['us'] }), 1) // default market h2h
  assert.equal(oddsCallCost({ regions: ['us'], markets: ['h2h', 'spreads', 'totals'] }), 3)
  assert.equal(oddsCallCost({ regions: ['us', 'uk', 'eu'], markets: ['h2h', 'spreads', 'totals'] }), 9)
  assert.equal(oddsCallCost({ bookmakers: Array.from({ length: 10 }, (_, i) => `b${i}`), markets: ['h2h'] }), 1)
  assert.equal(oddsCallCost({ bookmakers: Array.from({ length: 11 }, (_, i) => `b${i}`), markets: ['h2h', 'totals'] }), 4)
  assert.equal(oddsCallCost({ regions: ['us', 'us'], markets: ['h2h', 'h2h'] }), 1) // repeats don't count twice
  assert.throws(() => oddsCallCost({ regions: [] }), /at least one region/) // never "free" by accident
})

test('an empty region list falls back to the default region, and is priced as such', async () => {
  const { c, calls } = client([json([])], { maxCostPerCall: 1 })
  await c.odds('basketball_example', { regions: [] })
  assert.equal(new URL(calls[0]!.url).searchParams.get('regions'), 'us')
})

test('Retry-After as seconds or as an HTTP date', () => {
  const now = Date.parse('2030-01-01T00:00:00Z')
  assert.equal(retryAfterSeconds('7', now), 7)
  assert.equal(retryAfterSeconds('Tue, 01 Jan 2030 00:00:12 GMT', now), 12)
  assert.equal(retryAfterSeconds('Mon, 31 Dec 2029 23:59:00 GMT', now), 0)
  assert.equal(retryAfterSeconds('soon', now), undefined)
  assert.equal(retryAfterSeconds(null, now), undefined)
})

test('the key goes in a header, never in the URL; the query is built as documented', async () => {
  const { c, calls } = client([json([], 200, quotaHeaders)])
  await c.odds('basketball_example', { regions: ['us', 'uk'], markets: ['h2h', 'spreads'] })
  assert.equal(calls.length, 1)
  const url = new URL(calls[0]!.url)
  assert.equal(url.origin + url.pathname, 'https://api.the-odds-api.com/v4/sports/basketball_example/odds/')
  assert.equal(url.searchParams.get('regions'), 'us,uk')
  assert.equal(url.searchParams.get('markets'), 'h2h,spreads')
  assert.equal(url.searchParams.get('oddsFormat'), 'decimal')
  assert.ok(!calls[0]!.url.includes(KEY))
  assert.equal(url.searchParams.get('apiKey'), null)
  assert.equal(calls[0]!.headers['x-api-key'], KEY)
})

test('bookmakers replace regions in the query', async () => {
  const { c, calls } = client([json([])])
  await c.odds('basketball_example', { regions: ['us'], bookmakers: ['book_a', 'book_b'] })
  const url = new URL(calls[0]!.url)
  assert.equal(url.searchParams.get('bookmakers'), 'book_a,book_b')
  assert.equal(url.searchParams.get('regions'), null)
})

test('usage headers are kept after each call', async () => {
  const { c } = client([json([], 200, quotaHeaders)])
  await c.odds('basketball_example')
  assert.deepEqual(c.quota, { remaining: 480, used: 20, last: 3 })
})

test('a call above maxCostPerCall is refused before any request', async () => {
  const { c, calls } = client([], { maxCostPerCall: 2 })
  await assert.rejects(c.odds('basketball_example', { markets: ['h2h', 'spreads', 'totals'] }), /cost 3 credits/)
  assert.equal(calls.length, 0)
})

test('429 and 5xx are retried with growing backoff; Retry-After is respected', async () => {
  const { c, calls, sleeps } = client(
    [json({ message: 'slow down' }, 429, { 'retry-after': '4' }), json({}, 503), json([{ id: 'x' }])],
    { backoffMs: 100 },
  )
  const events = await c.odds('basketball_example')
  assert.equal(events.length, 1)
  assert.equal(calls.length, 3)
  assert.deepEqual(sleeps, [4000, 150]) // max(Retry-After, 75), then 200 * (0.5 + 0.5 * 0.5)
})

test('network errors are retried, then reported', async () => {
  const { c, calls } = client([new Error('ECONNRESET'), new Error('ECONNRESET')], { maxRetries: 1 })
  await assert.rejects(c.sports(), (err: unknown) => err instanceof OddsApiError && err.status === 0 && /2 attempts/.test(err.message))
  assert.equal(calls.length, 2)
})

test('other 4xx answers are not retried, and carry the API error code when the body has one', async () => {
  const { c, calls } = client([
    json({ message: 'Usage quota has been reached', error_code: 'OUT_OF_USAGE_CREDITS' }, 401),
  ])
  await assert.rejects(c.odds('basketball_example'), (err: unknown) => {
    assert.ok(err instanceof OddsApiError)
    assert.equal(err.status, 401)
    assert.equal(err.code, 'OUT_OF_USAGE_CREDITS')
    assert.match(err.message, /quota has been reached/)
    assert.ok(!err.message.includes(KEY))
    return true
  })
  assert.equal(calls.length, 1)
})

test('a non-JSON error body is kept as text', async () => {
  const { c } = client([new Response('bad gateway', { status: 400 })])
  await assert.rejects(c.sports(), /HTTP 400: bad gateway/)
})

test('the cache answers repeat calls within its TTL, and only those', async () => {
  let now = 0
  const { c, calls } = client([json([1]), json([2])], { cacheTtlMs: 1000, now: () => now })
  assert.deepEqual(await c.odds('basketball_example'), [1])
  now = 999
  assert.deepEqual(await c.odds('basketball_example'), [1])
  now = 1000
  assert.deepEqual(await c.odds('basketball_example'), [2])
  assert.equal(calls.length, 2)
})

test('bad sport keys and a missing key are refused locally', () => {
  assert.throws(() => new OddsApiClient({ apiKey: '' }), /API key is required/)
  const { c } = client([])
  assert.throws(() => c.odds('../sports'), RangeError)
})
