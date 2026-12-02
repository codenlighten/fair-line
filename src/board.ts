// From a list of events to a board: for each event and market, the consensus
// fair line across bookmakers and the best price on offer for each outcome.
//
// Books are only compared when they quote the same line: for spreads and totals
// a market is keyed by its outcome names together with their points, and the
// board shows the line quoted by the most books (the "main line").

import { devig, DevigError, type Devigged, type Method } from './devig.ts'
import { assertDecimal } from './odds.ts'
import type { Event } from './types.ts'

export interface OutcomeRow {
  name: string
  point?: number
  /** The highest decimal price on offer. */
  bestPrice: number
  /** Every book offering that best price. */
  bestBooks: string[]
  /** Consensus fair probability: the median over books, renormalised to sum to 1. */
  fairProbability: number
  /** 1 / fairProbability. */
  fairPrice: number
}

export interface MarketRow {
  eventId: string
  commenceTime: string
  matchup: string
  market: string
  method: Method
  /** Books that quoted this line and could be de-vigged. */
  books: number
  /** Books that quoted the market but were left out, with the reason. */
  skipped: { book: string; reason: string }[]
  /** Median margin over the books, as a fraction (0.045 is 4.5%). */
  medianMargin: number
  outcomes: OutcomeRow[]
}

export function median(xs: readonly number[]): number {
  if (xs.length === 0) throw new RangeError('median of an empty list')
  const s = [...xs].sort((a, b) => a - b)
  const mid = s.length >> 1
  return s.length % 2 ? s[mid]! : (s[mid - 1]! + s[mid]!) / 2
}

function outcomeKey(o: { name: string; point?: number }): string {
  return o.point === undefined ? o.name : `${o.name}@${o.point}`
}

function lineKey(outcomes: readonly { name: string; point?: number }[]): string {
  return outcomes.map(outcomeKey).sort().join('|')
}

function matchup(e: Event): string {
  if (e.away_team && e.home_team) return `${e.away_team} at ${e.home_team}`
  return e.sport_title ?? e.sport_key
}

interface Quote {
  book: string
  prices: Map<string, number> // outcome key -> decimal price
  outcomes: { name: string; point?: number }[]
}

export function buildBoard(events: readonly Event[], method: Method = 'shin'): MarketRow[] {
  const rows: MarketRow[] = []
  for (const event of events) {
    // market key -> line key -> quotes
    const byMarket = new Map<string, Map<string, Quote[]>>()
    for (const bm of event.bookmakers) {
      for (const m of bm.markets) {
        if (m.outcomes.length < 2) continue
        const key = lineKey(m.outcomes)
        const prices = new Map<string, number>()
        for (const o of m.outcomes) prices.set(outcomeKey(o), o.price)
        const lines = byMarket.get(m.key) ?? new Map<string, Quote[]>()
        const quotes = lines.get(key) ?? []
        quotes.push({ book: bm.title || bm.key, prices, outcomes: m.outcomes.map((o) => ({ name: o.name, point: o.point })) })
        lines.set(key, quotes)
        byMarket.set(m.key, lines)
      }
    }

    for (const [market, lines] of byMarket) {
      // Check every quote first, so the main line is chosen from usable quotes only.
      //   priced: every price is a valid decimal price (these count for the best price);
      //   fair:   priced, and the chosen method could de-vig it (these make the consensus).
      const checked = [...lines].map(([key, quotes]) => {
        const keys = quotes[0]!.outcomes.map(outcomeKey) // the first book's order: away, home, draw; over, under
        const priced: Quote[] = []
        const fair: { quote: Quote; d: Devigged }[] = []
        const rejected: MarketRow['skipped'] = []
        for (const q of quotes) {
          const prices = keys.map((k) => q.prices.get(k)!)
          try {
            prices.forEach(assertDecimal)
          } catch (err) {
            if (!(err instanceof RangeError)) throw err
            rejected.push({ book: q.book, reason: err.message })
            continue
          }
          priced.push(q)
          try {
            fair.push({ quote: q, d: devig(prices, method) })
          } catch (err) {
            if (!(err instanceof DevigError)) throw err
            rejected.push({ book: q.book, reason: `not in the consensus (${err.message}); its prices still count for best price` })
          }
        }
        return { key, keys, template: quotes[0]!.outcomes, priced, fair, rejected, all: quotes }
      })

      // The main line: the most books in the consensus; ties go to the lexically first key, so the board is deterministic.
      checked.sort((a, b) => b.fair.length - a.fair.length || (a.key < b.key ? -1 : 1))
      const main = checked[0]!
      if (main.fair.length === 0) continue
      const skipped: MarketRow['skipped'] = [...main.rejected]
      for (const other of checked.slice(1)) {
        for (const q of other.all) skipped.push({ book: q.book, reason: 'quotes a different line' })
      }

      const margins = main.fair.map((f) => f.d.margin)
      const medians = main.keys.map((_, i) => median(main.fair.map((f) => f.d.probabilities[i]!)))
      const total = medians.reduce((a, b) => a + b, 0)
      const outcomes: OutcomeRow[] = main.keys.map((k, i) => {
        let best = 0
        let bestBooks: string[] = []
        for (const q of main.priced) {
          const p = q.prices.get(k)!
          if (p > best) {
            best = p
            bestBooks = [q.book]
          } else if (p === best) {
            bestBooks.push(q.book)
          }
        }
        const t = main.template[i]!
        const fair = medians[i]! / total
        const row: OutcomeRow = { name: t.name, bestPrice: best, bestBooks, fairProbability: fair, fairPrice: 1 / fair }
        if (t.point !== undefined) row.point = t.point
        return row
      })

      rows.push({
        eventId: event.id,
        commenceTime: event.commence_time,
        matchup: matchup(event),
        market,
        method,
        books: margins.length,
        skipped,
        medianMargin: median(margins),
        outcomes,
      })
    }
  }
  rows.sort((a, b) => a.commenceTime.localeCompare(b.commenceTime) || a.matchup.localeCompare(b.matchup) || a.market.localeCompare(b.market))
  return rows
}
