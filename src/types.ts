// Shapes of The Odds API v4 responses, as documented at
// https://the-odds-api.com/liveapi/guides/v4/ . Only the fields this project
// reads are typed; the API may send more.

export interface Sport {
  key: string
  group: string
  title: string
  description: string
  active: boolean
  has_outrights: boolean
}

export interface Outcome {
  name: string
  /** Decimal odds, unless the request asked for oddsFormat=american. */
  price: number
  /** The line for spreads and totals. */
  point?: number
  /** Player name on some non-featured markets. */
  description?: string
}

export interface Market {
  key: string
  last_update?: string
  outcomes: Outcome[]
}

export interface Bookmaker {
  key: string
  title: string
  last_update?: string
  markets: Market[]
}

export interface Event {
  id: string
  sport_key: string
  sport_title?: string
  commence_time: string
  home_team?: string
  away_team?: string
  bookmakers: Bookmaker[]
}

export interface Quota {
  /** Credits left until the plan resets (x-requests-remaining). */
  remaining?: number
  /** Credits used since the last reset (x-requests-used). */
  used?: number
  /** What the last call cost (x-requests-last). */
  last?: number
}
