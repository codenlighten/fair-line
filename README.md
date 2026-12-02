# fair-line

Consensus fair lines and best prices from [The Odds API](https://the-odds-api.com/), in TypeScript with no runtime
dependencies.

Every bookmaker's price carries a margin: a market's implied probabilities add up to more than 100%. fair-line takes
the margin out of each book's prices, combines the books into one consensus fair line, and shows next to it the best
price on offer for each outcome. It works as a command-line tool, a library and a small live board in the browser.

It reads odds data only. It places no bets and gives no betting advice.

```
$ node src/cli.ts board --fixture test/fixtures/events.json --markets h2h,spreads
Eastgate Athletic at Millbrook Rovers  ·  h2h  ·  2030-01-14 15:00 UTC
  2 book(s), median margin 5.10%, fair line by shin
  outcome            fair %  fair price  best price  american  best at
  Millbrook Rovers   45.2%   2.212       2.15        +115      Book B
  Eastgate Athletic  26.6%   3.765       3.60        +260      Book A
  Draw               28.2%   3.543       3.40        +240      Book A
  (left out: Book E, decimal odds must be a finite number above 1, got 1)

Ridgeview Owls at Harbor City Gulls  ·  h2h  ·  2030-01-15 00:30 UTC
  4 book(s), median margin 3.78%, fair line by shin
  outcome            fair %  fair price  best price  american  best at
  Ridgeview Owls     35.9%   2.788       2.70        +170      Book B, Book D
  Harbor City Gulls  64.1%   1.559       1.55        -182      Book C

Ridgeview Owls at Harbor City Gulls  ·  spreads  ·  2030-01-15 00:30 UTC
  3 book(s), median margin 4.71%, fair line by shin
  outcome                 fair %  fair price  best price  american  best at
  Ridgeview Owls +4.5     50.0%   2.000       1.95        -105      Book B
  Harbor City Gulls -4.5  50.0%   2.000       1.92        -109      Book D
  (left out: Book C, quotes a different line)
```

The teams, books and prices above are invented. They come from `test/fixtures/events.json`, which the tests use too.
With `ODDS_API_KEY` set, `--sport basketball_nba` in place of `--fixture` gives the same kind of board for live games.

## What it does

- **Four ways to remove the margin**, chosen with `--method`:

  | method | fair probability | the margin is assumed to fall |
  |---|---|---|
  | `multiplicative` | q_i / S | in proportion to each price |
  | `additive` | q_i − (S − 1) / n | equally on every outcome (refused when a long shot would go to zero) |
  | `power` | q_i^k, with k chosen so the sum is 1 | more heavily on long shots |
  | `shin` (default) | Shin (1993): from a share z of informed money | more heavily on long shots |

  Here q_i = 1 / decimal price, S is their sum and n the number of outcomes. Power and Shin are solved by bisection.
  For two-outcome markets Shin and additive give the same answer, and a test checks it.
- **A consensus across books.** Each book is de-vigged on its own. The consensus for each outcome is the median of
  the books' fair probabilities, renormalised to sum to 1, so one book far off the market moves it little.
- **Like with like.** Spreads and totals are compared only between books quoting the same line. The line quoted by
  the most books is shown, and any book left out is named with the reason. So is a book with an impossible price.
- **Price formats.** Decimal, American and fractional, both ways. Fractions use the best rational approximation, so
  1.909 is 10/11.
- **A careful API client:**
  - The key goes in the `x-api-key` header, never in the URL, so it stays out of logs and error messages.
  - Each call's cost is computed before it is sent, using the documented rule (markets × regions, where every 10
    bookmakers count as one region). `--max-cost` refuses a call above a limit.
  - The usage headers (`x-requests-remaining`, `-used`, `-last`) are kept after every call.
  - 429 and 5xx answers are retried with exponential backoff and jitter, and `Retry-After` is respected. Other 4xx
    answers fail at once with the API's error code.
  - Answers can be cached in memory.
- **A live board** (`fair-line serve`). One poller refreshes on a fixed interval of at least 60 s and pushes each new
  board to every open browser over Server-Sent Events. More viewers never means more API calls. If a refresh fails,
  the last good board stays on screen with the error shown.

## Use

Node 22.18 or later runs the TypeScript sources directly, with no build step.

```bash
git clone https://github.com/codenlighten/fair-line && cd fair-line

# No key needed:
node src/cli.ts convert -110              # decimal 1.909, fractional 10/11, implied 52.38%
node src/cli.ts devig 1.25 4.5 15         # one market, every method side by side
node src/cli.ts board --fixture test/fixtures/events.json
node src/cli.ts cost --markets h2h,spreads,totals --regions us,uk     # 6 credits per refresh

# With a key (at the time of writing, the free plan has 500 credits a month):
export ODDS_API_KEY=...                   # never commit it
node src/cli.ts sports                    # free: does not use quota
node src/cli.ts board --sport basketball_nba --markets h2h,spreads --max-cost 2
node src/cli.ts serve --sport basketball_nba --interval 300     # http://localhost:8080/
```

A refresh every 300 s with one market and one region costs 288 credits a day. Run `fair-line cost` before choosing
an interval.

Docker:

```bash
docker build -t fair-line .
docker run --rm -p 8080:8080 -e ODDS_API_KEY fair-line serve --sport basketball_nba --interval 300
```

As a library:

```ts
import { OddsApiClient } from './src/client.ts'
import { buildBoard } from './src/board.ts'
import { devig } from './src/devig.ts'

devig([1.91, 1.91], 'shin').probabilities        // [0.5, 0.5]

const client = new OddsApiClient({ apiKey: process.env.ODDS_API_KEY!, maxCostPerCall: 3 })
const rows = buildBoard(await client.odds('basketball_nba', { markets: ['h2h'] }), 'power')
console.log(client.quota)                          // { remaining, used, last }
```

## Tests

```bash
npm ci && npm run check      # tsc --noEmit, then node --test
```

The tests need no key and make no network calls. The API is replaced by a fake `fetch`. Among them:

- Shin and power recover the true probabilities, and z or k, from prices built with their own models.
- Seeded property tests over 500 random markets check that every method sums to 1, stays between 0 and 1, and keeps
  the order of the prices.
- The client sends the key only in a header.
- The client's retry, backoff and cache are timed with an injected clock.
- The live board pushes a refresh, and keeps the last board with an error when a refresh fails.

CI runs them on Node 22 and 24 and builds the Docker image.

## Data and terms

- **Where the data comes from:** odds data is from [The Odds API](https://the-odds-api.com/). Their terms allow
  displaying it and deriving values from it. They don't allow redistributing it as a raw data feed.
- **What the repository holds:** no real API output. The fixtures are invented.
- **Bookmaker names** appear only as the API supplies them, for identification and comparison.
- **What the numbers are:** fair lines are statistical estimates from bookmakers' prices, not predictions or
  recommendations.
- If you gamble, do so responsibly. 18+.

## License

MIT © 2026 Gregory J. Ward
