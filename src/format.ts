// Plain-text rendering of a board for the terminal.

import type { MarketRow } from './board.ts'
import { formatAmerican } from './odds.ts'

const pct = (x: number, digits = 1) => `${(x * 100).toFixed(digits)}%`

function table(rows: string[][]): string {
  const widths = rows[0]!.map((_, c) => Math.max(...rows.map((r) => r[c]!.length)))
  return rows.map((r) => r.map((cell, c) => cell.padEnd(widths[c]!)).join('  ').trimEnd()).join('\n')
}

/** "Owls +4.5" on a spread; "Over 221.5" on a total; the bare name otherwise. */
export function outcomeLabel(market: string, o: { name: string; point?: number }): string {
  if (o.point === undefined) return o.name
  const signed = market === 'spreads' && o.point > 0 ? `+${o.point}` : String(o.point)
  return `${o.name} ${signed}`
}

export function renderBoard(rows: readonly MarketRow[]): string {
  if (rows.length === 0) return 'No markets to show.'
  const out: string[] = []
  for (const r of rows) {
    out.push(
      `${r.matchup}  ·  ${r.market}  ·  ${new Date(r.commenceTime).toISOString().slice(0, 16).replace('T', ' ')} UTC`,
    )
    out.push(`  ${r.books} book(s), median margin ${pct(r.medianMargin, 2)}, fair line by ${r.method}`)
    const body = [['  outcome', 'fair %', 'fair price', 'best price', 'american', 'best at']]
    for (const o of r.outcomes) {
      const name = outcomeLabel(r.market, o)
      body.push([
        `  ${name}`,
        pct(o.fairProbability),
        o.fairPrice.toFixed(3),
        o.bestPrice.toFixed(2),
        formatAmerican(o.bestPrice),
        o.bestBooks.join(', '),
      ])
    }
    out.push(table(body))
    for (const s of r.skipped) out.push(`  (left out: ${s.book}, ${s.reason})`)
    out.push('')
  }
  return out.join('\n')
}
