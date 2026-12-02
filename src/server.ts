// A live board in the browser over Server-Sent Events, with no dependencies.
//
// One poller fetches the odds on a fixed interval and pushes each new board to
// every connected browser, so the number of viewers never changes the number of
// API calls. A browser that connects gets the latest board at once.

import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http'
import type { MarketRow } from './board.ts'
import type { Quota } from './types.ts'

export interface Snapshot {
  at: string
  rows: MarketRow[]
  quota?: Quota
  error?: string
}

export interface LiveBoardOptions {
  /** Produces a fresh board. Called once at start and then every intervalMs. */
  load: () => Promise<Omit<Snapshot, 'at'>>
  intervalMs: number
  title?: string
}

export interface LiveBoard {
  server: Server
  /** Runs one load now and pushes it (used at start and in tests). */
  refresh: () => Promise<void>
  close: () => Promise<void>
}

const PAGE = (title: string) => `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>${title}</title>
<style>
  :root { color-scheme: light dark; font-family: system-ui, sans-serif; }
  body { margin: 2rem auto; max-width: 60rem; padding: 0 1rem; }
  h1 { font-size: 1.3rem; } .meta { color: GrayText; font-size: .9rem; }
  section { margin: 1.5rem 0; } h2 { font-size: 1rem; margin-bottom: .3rem; }
  table { border-collapse: collapse; width: 100%; font-variant-numeric: tabular-nums; }
  th, td { text-align: left; padding: .25rem .6rem; border-bottom: 1px solid color-mix(in srgb, CanvasText 15%, transparent); }
  td.n, th.n { text-align: right; } .err { color: #b3261e; }
</style></head>
<body>
<h1>${title}</h1>
<p class="meta" id="meta">Connecting…</p>
<div id="board"></div>
<p class="meta">Fair lines are estimates computed from the bookmakers' prices. Odds data tooling only: no bet placement, no betting advice. 18+.</p>
<script>
const el = (tag, text, cls) => { const e = document.createElement(tag); if (text !== undefined) e.textContent = text; if (cls) e.className = cls; return e }
const pct = (x) => (x * 100).toFixed(1) + '%'
function render(s) {
  const meta = document.getElementById('meta')
  meta.textContent = 'Updated ' + new Date(s.at).toLocaleTimeString() +
    (s.quota && s.quota.remaining !== undefined ? ' · API credits left: ' + s.quota.remaining : '')
  if (s.error) meta.append(' · ', el('span', 'last refresh failed: ' + s.error, 'err'))
  const board = document.getElementById('board')
  board.replaceChildren()
  if (!s.rows.length) board.append(el('p', 'No markets to show.'))
  for (const r of s.rows) {
    const sec = el('section')
    sec.append(el('h2', r.matchup + ' · ' + r.market))
    sec.append(el('p', r.books + ' book(s), median margin ' + pct(r.medianMargin) + ', fair line by ' + r.method, 'meta'))
    const t = el('table'), head = el('tr')
    for (const [h, n] of [['Outcome'], ['Fair %', 1], ['Fair price', 1], ['Best price', 1], ['Best at']]) head.append(el('th', h, n ? 'n' : ''))
    t.append(head)
    for (const o of r.outcomes) {
      const tr = el('tr')
      tr.append(el('td', o.point === undefined ? o.name : o.name + ' ' + (r.market === 'spreads' && o.point > 0 ? '+' : '') + o.point))
      tr.append(el('td', pct(o.fairProbability), 'n'), el('td', o.fairPrice.toFixed(3), 'n'), el('td', o.bestPrice.toFixed(2), 'n'))
      tr.append(el('td', o.bestBooks.join(', ')))
      t.append(tr)
    }
    sec.append(t)
    board.append(sec)
  }
}
const es = new EventSource('events')
es.addEventListener('board', (e) => render(JSON.parse(e.data)))
es.onerror = () => { document.getElementById('meta').textContent = 'Disconnected; retrying…' }
</script></body></html>`

function escapeHtml(s: string): string {
  return s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`)
}

export function startLiveBoard(opts: LiveBoardOptions): LiveBoard {
  const clients = new Set<ServerResponse>()
  let latest: Snapshot | undefined
  let running = false
  const page = PAGE(escapeHtml(opts.title ?? 'fair-line'))

  const send = (res: ServerResponse, s: Snapshot) => res.write(`event: board\ndata: ${JSON.stringify(s)}\n\n`)

  async function refresh(): Promise<void> {
    if (running) return // never overlap two loads
    running = true
    try {
      const next = await opts.load()
      latest = { at: new Date().toISOString(), ...next }
    } catch (err) {
      // Keep showing the last good board, marked with the error.
      latest = { at: new Date().toISOString(), rows: latest?.rows ?? [], quota: latest?.quota, error: (err as Error).message }
    } finally {
      running = false
    }
    for (const c of clients) send(c, latest)
  }

  const server = createServer((req: IncomingMessage, res: ServerResponse) => {
    const path = new URL(req.url ?? '/', 'http://localhost').pathname
    if (req.method !== 'GET') {
      res.writeHead(405, { allow: 'GET' }).end()
    } else if (path === '/') {
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' }).end(page)
    } else if (path === '/events') {
      res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-store', connection: 'keep-alive' })
      res.write(': connected\n\n')
      clients.add(res)
      if (latest) send(res, latest)
      req.on('close', () => clients.delete(res))
    } else if (path === '/healthz') {
      res.writeHead(200, { 'content-type': 'text/plain' }).end('ok\n')
    } else {
      res.writeHead(404).end()
    }
  })

  const timer = setInterval(() => void refresh(), opts.intervalMs)
  timer.unref()
  // Comments keep idle connections open through proxies.
  const keepAlive = setInterval(() => {
    for (const c of clients) c.write(': ping\n\n')
  }, 25_000)
  keepAlive.unref()

  return {
    server,
    refresh,
    close: () =>
      new Promise<void>((resolve, reject) => {
        clearInterval(timer)
        clearInterval(keepAlive)
        for (const c of clients) c.end()
        clients.clear()
        server.close((err) => (err ? reject(err) : resolve()))
      }),
  }
}
