// A small typed client for The Odds API v4.
//
// - The key travels in the x-api-key header, never in the URL, so it does not
//   end up in proxy logs, error messages or the cache.
// - Every response's usage headers are kept in `quota`.
// - The documented cost of an /odds call (markets x regions, where every 10
//   bookmakers count as one region) is computed before the call, and a call
//   above `maxCostPerCall` is refused without touching the network.
// - Rate limiting (HTTP 429), 5xx answers and network errors are retried with
//   exponential backoff; other 4xx answers are not, since retrying cannot fix them.
// - Successful answers can be cached in memory for `cacheTtlMs`.

import type { Event, Quota, Sport } from './types.ts'

export const DEFAULT_BASE_URL = 'https://api.the-odds-api.com'

export interface ClientOptions {
  apiKey: string
  baseUrl?: string
  /** Retries after the first attempt, for 429, 5xx and network errors. Default 3. */
  maxRetries?: number
  /** First backoff in ms; doubles on each retry, with jitter. Default 1000. */
  backoffMs?: number
  /** Cache successful answers for this long. Default 0 (off). */
  cacheTtlMs?: number
  /** Refuse /odds calls whose documented cost is above this. Default: no limit. */
  maxCostPerCall?: number
  /** Injectable for tests. */
  fetch?: typeof fetch
  sleep?: (ms: number) => Promise<void>
  now?: () => number
  random?: () => number
}

export interface OddsQuery {
  regions?: string[]
  markets?: string[]
  bookmakers?: string[]
  eventIds?: string[]
  commenceTimeFrom?: string
  commenceTimeTo?: string
}

export class OddsApiError extends Error {
  readonly status: number
  /** The API's error code (for example OUT_OF_USAGE_CREDITS) when the body carries one. */
  readonly code: string | undefined
  constructor(message: string, status: number, code?: string) {
    super(message)
    this.name = 'OddsApiError'
    this.status = status
    this.code = code
  }
}

/** The documented quota cost of one /odds call. */
export function oddsCallCost(query: Pick<OddsQuery, 'regions' | 'markets' | 'bookmakers'>): number {
  const markets = query.markets?.length ? new Set(query.markets).size : 1 // the API defaults to h2h
  if (query.bookmakers?.length) return markets * Math.ceil(new Set(query.bookmakers).size / 10)
  if (!query.regions?.length) throw new RangeError('a call needs at least one region or bookmaker')
  return markets * new Set(query.regions).size
}

/** Retry-After is either a number of seconds or an HTTP date. Returns seconds, or undefined. */
export function retryAfterSeconds(value: string | null, now: number): number | undefined {
  if (value === null || value.trim() === '') return undefined
  if (/^\d+$/.test(value.trim())) return Number(value.trim())
  const at = Date.parse(value)
  return Number.isNaN(at) ? undefined : Math.max(0, (at - now) / 1000)
}

function headerInt(h: Headers, name: string): number | undefined {
  const v = h.get(name)
  if (v === null || v.trim() === '') return undefined
  const n = Number(v)
  return Number.isFinite(n) ? n : undefined
}

export class OddsApiClient {
  quota: Quota = {}
  #opts: Required<Omit<ClientOptions, 'maxCostPerCall'>> & { maxCostPerCall: number }
  #cache = new Map<string, { at: number; body: unknown }>()

  constructor(options: ClientOptions) {
    if (!options.apiKey) throw new Error('an API key is required (set ODDS_API_KEY)')
    this.#opts = {
      baseUrl: DEFAULT_BASE_URL,
      maxRetries: 3,
      backoffMs: 1000,
      cacheTtlMs: 0,
      maxCostPerCall: Infinity,
      fetch: globalThis.fetch.bind(globalThis),
      sleep: (ms) => new Promise((r) => setTimeout(r, ms)),
      now: Date.now,
      random: Math.random,
      // Only options actually given override the defaults (an explicit undefined doesn't).
      ...(Object.fromEntries(Object.entries(options).filter(([, v]) => v !== undefined)) as ClientOptions),
    }
  }

  /** In-season sports (all=true for every sport). Free: it does not use quota. */
  sports(all = false): Promise<Sport[]> {
    return this.#get<Sport[]>('/v4/sports/', all ? { all: 'true' } : {})
  }

  /** Featured-market odds for one sport, in decimal format. */
  odds(sport: string, query: OddsQuery = {}): Promise<Event[]> {
    if (!/^[a-z0-9_]+$/.test(sport)) throw new RangeError(`not a sport key: ${sport}`)
    const regions = query.regions?.length ? query.regions : ['us'] // an empty list means the default, as in the CLI
    const cost = oddsCallCost({ ...query, regions })
    if (cost > this.#opts.maxCostPerCall) {
      return Promise.reject(
        new RangeError(`this call would cost ${cost} credits, above the limit of ${this.#opts.maxCostPerCall}`),
      )
    }
    const params: Record<string, string> = { oddsFormat: 'decimal', dateFormat: 'iso' }
    if (query.bookmakers?.length) params.bookmakers = query.bookmakers.join(',')
    else params.regions = regions.join(',')
    if (query.markets?.length) params.markets = query.markets.join(',')
    if (query.eventIds?.length) params.eventIds = query.eventIds.join(',')
    if (query.commenceTimeFrom) params.commenceTimeFrom = query.commenceTimeFrom
    if (query.commenceTimeTo) params.commenceTimeTo = query.commenceTimeTo
    return this.#get<Event[]>(`/v4/sports/${sport}/odds/`, params)
  }

  async #get<T>(path: string, params: Record<string, string>): Promise<T> {
    const url = new URL(path, this.#opts.baseUrl)
    for (const [k, v] of Object.entries(params)) url.searchParams.set(k, v)
    const key = url.toString()

    const hit = this.#cache.get(key)
    if (hit && this.#opts.now() - hit.at < this.#opts.cacheTtlMs) return hit.body as T

    for (let attempt = 0; ; attempt++) {
      let res: Response
      try {
        res = await this.#opts.fetch(key, { headers: { 'x-api-key': this.#opts.apiKey, accept: 'application/json' } })
      } catch (err) {
        if (attempt < this.#opts.maxRetries) {
          await this.#backoff(attempt)
          continue
        }
        throw new OddsApiError(`network error after ${attempt + 1} attempts: ${(err as Error).message}`, 0)
      }

      this.#readQuota(res.headers)
      if (res.ok) {
        const body = (await res.json()) as T
        if (this.#opts.cacheTtlMs > 0) this.#cache.set(key, { at: this.#opts.now(), body })
        return body
      }

      const retryable = res.status === 429 || res.status >= 500
      if (retryable && attempt < this.#opts.maxRetries) {
        await res.body?.cancel()
        await this.#backoff(attempt, retryAfterSeconds(res.headers.get('retry-after'), this.#opts.now()))
        continue
      }
      throw await this.#error(res)
    }
  }

  #readQuota(h: Headers): void {
    const remaining = headerInt(h, 'x-requests-remaining')
    const used = headerInt(h, 'x-requests-used')
    const last = headerInt(h, 'x-requests-last')
    if (remaining !== undefined || used !== undefined || last !== undefined) this.quota = { remaining, used, last }
  }

  #backoff(attempt: number, retryAfterSeconds?: number): Promise<void> {
    const base = this.#opts.backoffMs * 2 ** attempt
    const jittered = base / 2 + this.#opts.random() * (base / 2)
    const ms = retryAfterSeconds !== undefined ? Math.max(retryAfterSeconds * 1000, jittered) : jittered
    return this.#opts.sleep(ms)
  }

  async #error(res: Response): Promise<OddsApiError> {
    // The error body's format isn't documented; read a message and error_code if present.
    const text = await res.text().catch(() => '')
    let message = text.slice(0, 300) || res.statusText
    let code: string | undefined
    try {
      const j = JSON.parse(text) as { message?: unknown; error_code?: unknown }
      if (typeof j.message === 'string') message = j.message
      if (typeof j.error_code === 'string') code = j.error_code
    } catch {
      // not JSON; keep the text
    }
    return new OddsApiError(`HTTP ${res.status}: ${message}`, res.status, code)
  }
}
