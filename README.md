# multi-exchange-stop-hunt-mcp

```sh
npm install multi-exchange-stop-hunt-mcp@0.1.0
npx -y multi-exchange-stop-hunt-mcp@0.1.0 --help
```

Scan closed candles and visible order books across ten venues without keys. Use the same detector from MCP, the command line or a typed ESM import. Requires Node.js 22.13+.

> **Hyperliquid referral and 0.1% builder fee**
> On live orders and cancellations the [Hyperliquid SDK](https://github.com/sieblyio/hyperliquid-api#referral--builder-codes-4-fee-discount) attempts to set the SIEBLY referral. With builder approval, orders include a 0.1% builder fee. If approval is missing, a main-wallet signer can trigger an automatic approval attempt in the background. Agent wallets cannot grant approval. An order may proceed without the builder code if approval cannot be confirmed. Review [Hyperliquid’s builder rules](https://hyperliquid.gitbook.io/hyperliquid-docs/trading/builder-codes) before enabling writes.

All order paths default to dry runs. **Live execution sends only the limit entry.** Stops and targets are planning levels. A marketable limit can fill immediately. The calculated stop distance does not bound actual losses.

## Install from GitHub

```sh
npm install github:LostInSpacexoxo/multi-exchange-stop-hunt-mcp
npx multi-exchange-stop-hunt-mcp --fixture scan_stop_hunts
```

The versioned npm commands assume 0.1.0 has been published. In a source checkout run `npm ci` and use `node dist/cli.js` in place of `npx multi-exchange-stop-hunt-mcp`. The source prepare script compiles TypeScript.

## Try it offline

```sh
npx multi-exchange-stop-hunt-mcp --fixture --csv scan_stop_hunts '{"exchanges":["binance","htx"]}'
```

**Fixture output** from the built CLI

```csv
"symbol","timeframe","exchange","time","direction","excursionBps","reclaimBps","wickToBody","volumeZ","severity","levels","confirmations","coverage","scope"
"BTC","5m","binance","1735689600000","high","200","50","5","12.7279","100","{""side"":""sell"",""entry"":100,""stop"":102,""target"":98}","1","2","isolated"
```

HTX had a comparable bar but no qualifying sweep. The Binance high pierced 100 by 200 basis points and closed 50 basis points below it. To preview that fade, supply the returned levels and a base quantity.

```sh
npx multi-exchange-stop-hunt-mcp --fixture plan_reclaim_order '{"exchange":"binance","symbol":"BTC","side":"sell","entry":100,"stop":102,"target":98,"quantity":0.2}'
```

**Fixture output** using the synthetic 0.01 tick and 0.001 lot

```json
{
  "exchange": "binance",
  "symbol": "BTC",
  "product": "BTCUSDT",
  "type": "limit",
  "side": "sell",
  "entry": "100",
  "quantity": "0.2",
  "stop": "102",
  "target": "98",
  "notional": "20",
  "risk": "0.4",
  "dryRun": true
}
```

## MCP setup

With no tool name the process serves stdio. Diagnostics go to stderr. These configurations enable public market data and dry runs. Append `--fixture` for offline use.

### [Claude Code](https://code.claude.com/docs/en/mcp)

```sh
claude mcp add --transport stdio stop-hunt -- npx -y multi-exchange-stop-hunt-mcp@0.1.0
```

### [Claude Desktop](https://modelcontextprotocol.io/docs/develop/connect-local-servers) and [Cursor](https://cursor.com/docs/context/mcp)

Use this in `claude_desktop_config.json` or `.cursor/mcp.json`. Merge the entry into any existing `mcpServers` object.

```json
{
  "mcpServers": {
    "stop-hunt": {
      "command": "npx",
      "args": ["-y", "multi-exchange-stop-hunt-mcp@0.1.0"]
    }
  }
}
```

### [Codex](https://developers.openai.com/codex/mcp/)

Add to `~/.codex/config.toml`.

```toml
[mcp_servers.stop_hunt]
command = "npx"
args = ["-y", "multi-exchange-stop-hunt-mcp@0.1.0"]
```

### Streamable HTTP

```sh
npx multi-exchange-stop-hunt-mcp --http --port 3000
```

Connect to `http://127.0.0.1:3000/mcp` with a Streamable HTTP client. Sessions expire after 30 minutes idle. Keep this unauthenticated listener private. Other local processes can call tools and supply confirmation. Prefer stdio on shared machines.

## CLI and tool inputs

Pass a tool name followed by a single JSON object. Scans report errors per market. A CLI scan exits nonzero if all markets failed. CSV exports only sweeps and escapes formula prefixes. Omit `--csv` to see coverage, quotes and errors.

```sh
npx multi-exchange-stop-hunt-mcp list_supported_exchanges
npx multi-exchange-stop-hunt-mcp scan_stop_hunts '{"symbols":["BTC","ETH"],"timeframes":["5m","1h"],"lookback":30,"recent":3,"minExcursionBps":8,"minWickRatio":2,"minVolumeZ":2}'
npx multi-exchange-stop-hunt-mcp compare_venue_wicks '{"symbols":["BTC"],"timeframes":["15m"]}'
npx multi-exchange-stop-hunt-mcp inspect_liquidity_levels '{"exchange":"coinbase","symbol":"BTC","timeframe":"5m","clusterBps":10}'
```

- `list_supported_exchanges` lists venue IDs, example products, intervals and capabilities.
- `scan_stop_hunts` and `compare_venue_wicks` accept `exchanges` (all by default), `symbols` (default BTC, up to five uppercase base assets) and `timeframes` (default 5m, choices 1m, 5m, 15m, 1h). Up to 40 distinct combinations per request. Product availability varies. Check the returned product, particularly when comparing USD, USDT and perpetual markets.
- `compare_venue_wicks` also ranks upper and lower wick lengths in basis points of close for each aligned interval. Market summaries show recent highs and lows and the last closed bar's wick lengths in price units.
- `inspect_liquidity_levels` takes one `exchange`, `symbol`, optional `timeframe`, `lookback` and `clusterBps` (default 10). Alongside the window extremes, the tool reports up to three nearby local peaks above the ask and troughs below the bid. Each pivot is compared with one bar on either side. At least two touches within the specified distance form a cluster. Depth sums displayed base units at and beyond that level in the retrieved snapshot. Zero can mean the level lies outside the snapshot. Stop locations are inferred.
- `plan_reclaim_order` requires `exchange`, `symbol`, `side` (buy or sell), `entry`, `stop`, `target` and `quantity`. Optional `maxNotional` and `maxRisk` can lower the hard limits. Prices and quantities are positive JSON numbers. Outputs use decimal strings. The planner fetches public increments, rounds quantity down, rounds buy entries down and sell entries up, and checks level ordering and minimums.
- `execute_reclaim_order` accepts the same input plus optional boolean `confirmLive`. For cancellation supply only `exchange`, `symbol`, `cancelOrderId` (string) and optional `confirmLive`. Extra fields, including credentials, are rejected.

### Signal calculation

Each of the most recent three completed bars (configurable from 1 to 10) is tested against its preceding 20 contiguous bars (`lookback` from 5 to 100). A high sweep must exceed the prior high by at least 5 bps, then close strictly inside the prior range. A low sweep mirrors this. The corresponding wick must exceed twice the absolute body and the base-volume z-score must reach 2 using the preceding population standard deviation. Change these thresholds with `minExcursionBps`, `minWickRatio` and `minVolumeZ`.

Excursion and reclaim use the breached level as denominator. Severity rounds the sum of excursion bps capped at 30, reclaim bps capped at 20, and five times each of wick ratio and z-score capped at 25 apiece. A positive wick on a doji or a volume spike over a constant baseline gets full credit for that term and reports a null ratio or z-score. Scores rank patterns and carry no probability estimate.

Times are UTC opening timestamps in milliseconds. Confirmations count distinct venues including the reporting venue for the same base, interval, time and direction. An isolated sweep requires at least one other comparable venue. Without one it is unconfirmed. Multiple matching venues yield `multi-venue`. Entry is the reclaimed level, invalidation the wick extreme and target the opposite prior boundary.

## Live safeguards

`--fixture` always prevents writes. Otherwise execution requires all three of the following.

1. Launch with `npx multi-exchange-stop-hunt-mcp --live` or explicitly enable live mode on a library executor.
2. Provide `confirmLive: true` on that specific execution call.
3. Set credentials in the server process environment. Never pass them in JSON, command arguments or source code.

For each venue except Hyperliquid, prefix `_API_KEY` and `_API_SECRET` with the uppercase venue ID, for example `BINANCE_API_KEY` and `BINANCE_API_SECRET`. Coinbase uses the CDP key name and private key. Additional variables are `KUCOIN_PASSPHRASE`, `OKX_PASSPHRASE`, `BITGET_PASSPHRASE` and `HTX_ACCOUNT_ID` for the corresponding venues. Hyperliquid uses `HYPERLIQUID_PRIVATE_KEY`. Limit credentials to necessary trading permissions.

| Guard | Hard limit |
| --- | ---: |
| Entry price × base quantity | 100 quote units |
| Absolute stop distance × base quantity | 5 quote units |
| Submitted notional per server process or executor | 250 |
| Submitted notional per UTC day | 500 |
| Open or unresolved orders | 5 |

Totals count quote units one for one across venues without currency conversion. Fees, slippage, balances and other trading applications are outside this model. Spot sells require inventory. Hyperliquid trades perpetual contracts.

Live processes sharing the same state directory reserve capacity atomically in `~/.multi-exchange-stop-hunt/orders.sqlite`. Set `STOP_HUNT_STATE_DIR` to choose another private persistent directory. Use one directory across restarts. The journal stores a credential fingerprint, order IDs and exposure. Only matching owned orders can be canceled. Cancellation never restores notional budget.

An uncertain submission stays pending. A cancellation acknowledgment without confirmed closure stays reserved. There is no background fill reconciliation. Compare unresolved rows with the venue before retrying or marking a verified terminal row `closed` locally. Keep the journal intact for daily accounting.

## Typed ESM

```ts
import { analyze, fixture, type Scan } from 'multi-exchange-stop-hunt-mcp'

const request: Scan = { symbols: ['BTC'], exchanges: ['binance', 'htx'] }
const { sweeps, errors } = await analyze(request, fixture)
console.log(sweeps, errors)
```

Omit the second argument for public market data. The package also exports `readMarket`, `readRules`, `detect`, `inspect`, `compareWicks`, `planReclaimOrder`, `createExecutor`, `createTools`, `serve` and `toCSV`.

## Exchange SDKs

This project uses the Siebly SDKs because they make exchange integrations easy to use. Typed request and response models expose differences in candle layouts, native signing handles private requests, and SDK clients supply broker attribution automatically. Their WebSocket clients support reconnects. This detector uses REST snapshots.

| Venue ID | BTC market | npm | GitHub |
| --- | --- | --- | --- |
| gateio | USDT spot | [gateio-api](https://www.npmjs.com/package/gateio-api) | [gateio-api](https://github.com/sieblyio/gateio-api) |
| kucoin | USDT spot | [kucoin-api](https://www.npmjs.com/package/kucoin-api) | [kucoin-api](https://github.com/sieblyio/kucoin-api) |
| coinbase | USD spot | [coinbase-api](https://www.npmjs.com/package/coinbase-api) | [coinbase-api](https://github.com/sieblyio/coinbase-api) |
| hyperliquid | BTC perpetual | [@siebly/hyperliquid-api](https://www.npmjs.com/package/@siebly/hyperliquid-api) | [hyperliquid-api](https://github.com/sieblyio/hyperliquid-api) |
| kraken | USD spot | [@siebly/kraken-api](https://www.npmjs.com/package/@siebly/kraken-api) | [kraken-api](https://github.com/sieblyio/kraken-api) |
| htx | USDT spot | [@siebly/htx-api](https://www.npmjs.com/package/@siebly/htx-api) | [htx-api](https://github.com/sieblyio/htx-api) |
| binance | USDT spot | [binance](https://www.npmjs.com/package/binance) | [binance](https://github.com/sieblyio/binance) |
| bybit | USDT spot | [bybit-api](https://www.npmjs.com/package/bybit-api) | [bybit-api](https://github.com/sieblyio/bybit-api) |
| okx | USDT spot | [okx-api](https://www.npmjs.com/package/okx-api) | [okx-api](https://github.com/sieblyio/okx-api) |
| bitget | USDT spot | [bitget-api](https://www.npmjs.com/package/bitget-api) | [bitget-api](https://github.com/sieblyio/bitget-api) |

## Development

```sh
npm ci
npm run typecheck
npm run build
npm run lint
npm test
npm run verify:package
```

Offline tests intercept SDK requests, generate temporary signing material in memory and spawn the built MCP server on both transports. Package verification uses npm and tar in a temporary directory. The opt-in command `RUN_LIVE_TESTS=1 npm run test:live` contacts public exchange endpoints for all ten venues and both transports. It requires no credentials and never submits orders. Missing opt-in or failed venue checks produce a nonzero exit status.

[MIT license](LICENSE)
