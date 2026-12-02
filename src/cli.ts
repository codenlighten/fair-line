#!/usr/bin/env node
// fair-line: consensus fair lines and best prices from The Odds API.

import { readFile } from 'node:fs/promises'
import { parseArgs } from 'node:util'
import { buildBoard } from './board.ts'
import { OddsApiClient, oddsCallCost, type OddsQuery } from './client.ts'
import { devig, isMethod, METHODS, type Method } from './devig.ts'
import { renderBoard } from './format.ts'
import { americanToDecimal, decimalToAmerican, decimalToFractional, fractionalToDecimal, impliedProbability } from './odds.ts'
import { startLiveBoard } from './server.ts'
import type { Event, Quota } from './types.ts'

const HELP = `fair-line: consensus fair lines and best prices from The Odds API

Usage:
  fair-line board   --sport <key> [options]        print the board for one sport
  fair-line serve   --sport <key> [options]        live board in the browser (SSE)
  fair-line sports                                 list in-season sports (free call)
  fair-line cost    [--markets ...] [--regions ...] [--bookmakers ...]
                                                   credits one board refresh costs
  fair-line convert <price>                        e.g. 2.5, +150, -120, 3/2
  fair-line devig   <price> <price> [...]          fair probabilities by every method

Options:
  --sport <key>        e.g. basketball_nba (see "fair-line sports")
  --regions <list>     us,us2,uk,au,eu (default us)
  --markets <list>     h2h,spreads,totals (default h2h)
  --bookmakers <list>  bookmaker keys; overrides --regions
  --method <name>      ${METHODS.join(' | ')} (default shin)
  --fixture <file>     read events from a JSON file instead of the API
  --json               print the board as JSON
  --max-cost <n>       refuse a call that would cost more than n credits
  --port <n>           serve: port (default 8080)
  --interval <sec>     serve: refresh interval, at least 60 (default 300)

The API key is read from ODDS_API_KEY and sent as a header, never in the URL.
Odds data tooling only: no bet placement, no betting advice.`

const list = (s: string | undefined) => (s ? s.split(',').map((x) => x.trim()).filter(Boolean) : undefined)

function parsePrice(s: string): number {
  if (/^[+-]\d+(\.\d+)?$/.test(s)) return americanToDecimal(Number(s))
  if (/^\d+\s*\/\s*\d+$/.test(s)) return fractionalToDecimal(s)
  const d = Number(s)
  if (!Number.isFinite(d)) throw new RangeError(`not a price: ${s}`)
  return d
}

// Negative American prices (-120) look like options to parseArgs; carry them through as positionals.
const NEG = 'neg:'
const protectNegatives = (argv: string[]) => argv.map((a) => (/^-\d+(\.\d+)?$/.test(a) ? NEG + a.slice(1) : a))
const restoreNegative = (a: string) => (a.startsWith(NEG) ? `-${a.slice(NEG.length)}` : a)

async function main(argv: string[]): Promise<number> {
  const parsed = parseArgs({
    args: protectNegatives(argv),
    allowPositionals: true,
    allowNegative: false,
    options: {
      sport: { type: 'string' },
      regions: { type: 'string' },
      markets: { type: 'string' },
      bookmakers: { type: 'string' },
      method: { type: 'string', default: 'shin' },
      fixture: { type: 'string' },
      json: { type: 'boolean', default: false },
      'max-cost': { type: 'string' },
      port: { type: 'string', default: '8080' },
      interval: { type: 'string', default: '300' },
      help: { type: 'boolean', short: 'h', default: false },
    },
  })
  const values = parsed.values
  const [command, ...args] = parsed.positionals.map(restoreNegative)
  if (values.help || !command) {
    console.log(HELP)
    return command || values.help ? 0 : 1
  }

  if (!isMethod(values.method)) throw new RangeError(`unknown method ${values.method}; use ${METHODS.join(', ')}`)
  const method: Method = values.method
  const query: OddsQuery = { regions: list(values.regions), markets: list(values.markets), bookmakers: list(values.bookmakers) }

  const client = () =>
    new OddsApiClient({
      apiKey: process.env.ODDS_API_KEY ?? '',
      maxCostPerCall: values['max-cost'] ? Number(values['max-cost']) : undefined,
    })

  const loadEvents = async (): Promise<{ events: Event[]; quota?: Quota }> => {
    if (values.fixture) {
      // A fixture holds whatever markets it holds; --markets narrows them as the API would.
      const events = JSON.parse(await readFile(values.fixture, 'utf8')) as Event[]
      const keep = query.markets
      if (!keep) return { events }
      return {
        events: events.map((e) => ({
          ...e,
          bookmakers: e.bookmakers.map((b) => ({ ...b, markets: b.markets.filter((m) => keep.includes(m.key)) })),
        })),
      }
    }
    if (!values.sport) throw new RangeError('--sport is required (or --fixture)')
    const c = client()
    const events = await c.odds(values.sport, query)
    return { events, quota: c.quota }
  }

  switch (command) {
    case 'convert': {
      if (args.length !== 1) throw new RangeError('convert takes one price')
      const d = parsePrice(args[0]!)
      const a = decimalToAmerican(d)
      console.log(`decimal     ${d.toFixed(3)}`)
      console.log(`american    ${a > 0 ? '+' : ''}${a}`)
      console.log(`fractional  ${decimalToFractional(d)}`)
      console.log(`implied     ${(impliedProbability(d) * 100).toFixed(2)}%`)
      return 0
    }
    case 'devig': {
      if (args.length < 2) throw new RangeError('devig takes the prices of every outcome of one market')
      const prices = args.map(parsePrice)
      for (const m of METHODS) {
        try {
          const r = devig(prices, m)
          const extra = r.parameter === undefined ? '' : `  (${m === 'shin' ? 'z' : 'k'} = ${r.parameter.toFixed(4)})`
          console.log(`${m.padEnd(15)} ${r.probabilities.map((p) => `${(p * 100).toFixed(2)}%`.padStart(8)).join('')}${extra}`)
        } catch (err) {
          console.log(`${m.padEnd(15)} n/a: ${(err as Error).message}`)
        }
      }
      console.log(`margin          ${(devig(prices, 'multiplicative').margin * 100).toFixed(2)}%`)
      return 0
    }
    case 'cost': {
      const regions = query.regions?.length ? query.regions : ['us']
      console.log(`${oddsCallCost({ ...query, regions })} credit(s) per refresh`)
      return 0
    }
    case 'sports': {
      const c = client()
      for (const s of await c.sports()) console.log(`${s.key.padEnd(40)} ${s.title}`)
      return 0
    }
    case 'board': {
      const { events, quota } = await loadEvents()
      const rows = buildBoard(events, method)
      console.log(values.json ? JSON.stringify(rows, null, 2) : renderBoard(rows))
      if (quota?.remaining !== undefined && !values.json) {
        console.error(`API credits: last call ${quota.last ?? '?'}, ${quota.remaining} left`)
      }
      return 0
    }
    case 'serve': {
      const interval = Number(values.interval)
      if (!(interval >= 60)) throw new RangeError('--interval is in seconds and must be at least 60')
      const port = Number(values.port)
      const live = startLiveBoard({
        title: values.sport ? `fair-line · ${values.sport}` : 'fair-line',
        intervalMs: interval * 1000,
        load: async () => {
          const { events, quota } = await loadEvents()
          return { rows: buildBoard(events, method), quota }
        },
      })
      await live.refresh()
      live.server.listen(port, () => console.log(`fair-line: live board on http://localhost:${port}/ (refresh every ${interval} s)`))
      const stop = () => void live.close().then(() => process.exit(0))
      process.once('SIGINT', stop)
      process.once('SIGTERM', stop)
      return -1 // keep running
    }
    default:
      console.error(`unknown command: ${command}\n`)
      console.error(HELP)
      return 1
  }
}

main(process.argv.slice(2)).then(
  (code) => {
    if (code >= 0) process.exitCode = code
  },
  (err: Error) => {
    console.error(`fair-line: ${err.message}`)
    process.exitCode = 1
  },
)
