import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { buildBoard, median } from '../src/board.ts'
import { devig } from '../src/devig.ts'
import { renderBoard } from '../src/format.ts'
import type { Event } from '../src/types.ts'

// Invented events and bookmakers; no real API output is used anywhere in the tests.
const events = JSON.parse(readFileSync(new URL('./fixtures/events.json', import.meta.url), 'utf8')) as Event[]
const board = buildBoard(events, 'shin')
const row = (matchup: string, market: string) => {
  const r = board.find((x) => x.matchup.includes(matchup) && x.market === market)
  assert.ok(r, `${matchup} ${market}`)
  return r
}

test('median', () => {
  assert.equal(median([3, 1, 2]), 2)
  assert.equal(median([4, 1, 2, 3]), 2.5)
  assert.throws(() => median([]))
})

test('rows are ordered by start time, then matchup and market', () => {
  assert.deepEqual(
    board.map((r) => `${r.matchup}/${r.market}`),
    [
      'Eastgate Athletic at Millbrook Rovers/h2h',
      'Ridgeview Owls at Harbor City Gulls/h2h',
      'Ridgeview Owls at Harbor City Gulls/spreads',
      'Ridgeview Owls at Harbor City Gulls/totals',
    ],
  )
})

test('best price picks the highest price and names every book offering it', () => {
  const h2h = row('Ridgeview', 'h2h')
  const owls = h2h.outcomes.find((o) => o.name === 'Ridgeview Owls')!
  assert.equal(owls.bestPrice, 2.7)
  assert.deepEqual(owls.bestBooks, ['Book B', 'Book D'])
  const gulls = h2h.outcomes.find((o) => o.name === 'Harbor City Gulls')!
  assert.equal(gulls.bestPrice, 1.55)
  assert.deepEqual(gulls.bestBooks, ['Book C'])
})

test('the consensus is the median of each book\'s fair probability, renormalised', () => {
  const h2h = row('Ridgeview', 'h2h')
  const perBook = [
    [2.6, 1.53],
    [2.7, 1.5],
    [2.55, 1.55],
    [2.7, 1.48],
  ].map((p) => devig(p, 'shin').probabilities)
  const m0 = median(perBook.map((p) => p[0]!))
  const m1 = median(perBook.map((p) => p[1]!))
  assert.ok(Math.abs(h2h.outcomes[0]!.fairProbability - m0 / (m0 + m1)) < 1e-12)
  assert.ok(Math.abs(h2h.outcomes[0]!.fairProbability + h2h.outcomes[1]!.fairProbability - 1) < 1e-12)
  assert.ok(Math.abs(h2h.outcomes[0]!.fairPrice - 1 / h2h.outcomes[0]!.fairProbability) < 1e-12)
  assert.equal(h2h.books, 4)
})

test('spreads compare only books on the same line; a book on another line is left out and named', () => {
  const s = row('Ridgeview', 'spreads')
  assert.equal(s.books, 3)
  assert.deepEqual(s.skipped, [{ book: 'Book C', reason: 'quotes a different line' }])
  assert.deepEqual(
    s.outcomes.map((o) => [o.name, o.point]),
    [
      ['Ridgeview Owls', 4.5],
      ['Harbor City Gulls', -4.5],
    ],
  )
})

test('a market only some books quote still gets a row from those books', () => {
  assert.equal(row('Ridgeview', 'totals').books, 3)
})

test('a book with an impossible price (1.0) is left out with the reason; three-way markets work', () => {
  const s = row('Millbrook', 'h2h')
  assert.equal(s.books, 2)
  assert.equal(s.skipped.length, 1)
  assert.equal(s.skipped[0]!.book, 'Book E')
  assert.match(s.skipped[0]!.reason, /above 1/)
  // A left-out book is not offered as a best price either (Book E's 3.40 draw ties Book A's).
  assert.deepEqual(s.outcomes.find((o) => o.name === 'Draw')!.bestBooks, ['Book A'])
  assert.deepEqual(
    s.outcomes.map((o) => o.name),
    ['Millbrook Rovers', 'Eastgate Athletic', 'Draw'],
  )
})

test('every method gives a board, and the text rendering shows each row', () => {
  for (const m of ['multiplicative', 'power', 'shin', 'additive'] as const) {
    const b = buildBoard(events, m)
    assert.equal(b.length, 4)
    for (const r of b) assert.ok(Math.abs(r.outcomes.reduce((a, o) => a + o.fairProbability, 0) - 1) < 1e-12)
  }
  const text = renderBoard(board)
  assert.match(text, /Ridgeview Owls at Harbor City Gulls {2}· {2}spreads/)
  assert.match(text, /left out: Book C, quotes a different line/)
  assert.match(text, /Over 221\.5/)
  assert.match(text, /Harbor City Gulls -4\.5/)
  assert.doesNotMatch(text, /Over \+/)
  assert.equal(renderBoard([]), 'No markets to show.')
})

test('a book the method cannot de-vig still counts for best price, and the main line is chosen from usable quotes', () => {
  const ev: Event = {
    id: 'evt_invented_0003',
    sport_key: 'tennis_example',
    commence_time: '2030-02-01T10:00:00Z',
    home_team: 'P. Ostrava',
    away_team: 'L. Sandoval',
    bookmakers: [
      // A negative margin (implied sum 0.988): Shin refuses it, but 2.05 is the best price on offer.
      { key: 'x', title: 'Book X', markets: [{ key: 'h2h', outcomes: [{ name: 'L. Sandoval', price: 2.05 }, { name: 'P. Ostrava', price: 2.0 }] }] },
      { key: 'y', title: 'Book Y', markets: [{ key: 'h2h', outcomes: [{ name: 'L. Sandoval', price: 1.95 }, { name: 'P. Ostrava', price: 1.87 }] }] },
      // Two books on +1.5 with broken prices, one on +2.5 that is fine: +2.5 must be the main line.
      { key: 'p', title: 'Book P', markets: [{ key: 'spreads', outcomes: [{ name: 'L. Sandoval', price: 1, point: 1.5 }, { name: 'P. Ostrava', price: 1.9, point: -1.5 }] }] },
      { key: 'q', title: 'Book Q', markets: [{ key: 'spreads', outcomes: [{ name: 'L. Sandoval', price: 0.5, point: 1.5 }, { name: 'P. Ostrava', price: 1.9, point: -1.5 }] }] },
      { key: 'r', title: 'Book R', markets: [{ key: 'spreads', outcomes: [{ name: 'L. Sandoval', price: 1.8, point: 2.5 }, { name: 'P. Ostrava', price: 2.0, point: -2.5 }] }] },
    ],
  }
  const b = buildBoard([ev], 'shin')
  const h2h = b.find((r) => r.market === 'h2h')!
  assert.equal(h2h.books, 1) // only Book Y is in the consensus
  assert.equal(h2h.outcomes[0]!.bestPrice, 2.05)
  assert.deepEqual(h2h.outcomes[0]!.bestBooks, ['Book X'])
  assert.match(h2h.skipped[0]!.reason, /not in the consensus .*best price/)
  const spreads = b.find((r) => r.market === 'spreads')!
  assert.equal(spreads.books, 1)
  assert.equal(spreads.outcomes[0]!.point, 2.5)
  assert.deepEqual(spreads.skipped.map((x) => x.book).sort(), ['Book P', 'Book Q'])
})
