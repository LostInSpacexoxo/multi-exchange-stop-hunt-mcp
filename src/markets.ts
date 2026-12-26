import { RestClient as Gate } from "gateio-api";
import { SpotClient as Kucoin } from "kucoin-api";
import { CBAdvancedTradeClient as Coinbase } from "coinbase-api";
import { RestClient as Hyperliquid } from "@siebly/hyperliquid-api";
import { SpotClient as Kraken } from "@siebly/kraken-api";
import { SpotClient as Htx } from "@siebly/htx-api";
import { MainClient as Binance } from "binance";
import { RestClientV5 as Bybit } from "bybit-api";
import { RestClient as Okx } from "okx-api";
import { RestClientV2 as Bitget } from "bitget-api";
import {
	minutes,
	product,
	InputError,
	type Bar,
	type Market,
	type Level,
	type Venue,
	type Frame,
} from "./model.js";

const limit = 120;
const intervals = {
	"1m": "1min",
	"5m": "5min",
	"15m": "15min",
	"1h": "1hour",
} as const;
const granularities = {
	"1m": "ONE_MINUTE",
	"5m": "FIVE_MINUTE",
	"15m": "FIFTEEN_MINUTE",
	"1h": "ONE_HOUR",
} as const;

type Row = readonly (string | number | boolean)[];
function candle(row: Row): Bar {
	const [time, open, high, low, close, volume] = row.map(Number);
	return { time, open, high, low, close, volume };
}
function levels(rows: Row[]): Level[] {
	return rows.map(([p, q]) => [Number(p), Number(q)]);
}
function snapshot(bars: Bar[], book: { bids: Row[]; asks: Row[] }): Market {
	return { bars, bids: levels(book.bids), asks: levels(book.asks) };
}

async function fetchMarket(v: Venue, base: string, f: Frame, now: number) {
	const symbol = product(v, base),
		start = now - limit * minutes[f] * 60000;
	const since = Math.floor(start / 1000);
	switch (v) {
		case "gateio": {
			const c = new Gate();
			const [data, book] = await Promise.all([
				c.getSpotCandles({ currency_pair: symbol, interval: f, limit }),
				c.getSpotOrderBook({ currency_pair: symbol, limit: 20 }),
			]);
			return snapshot(
				data.map((r) => candle([+r[0] * 1000, r[5], r[3], r[4], r[2], r[6]])),
				book,
			);
		}
		case "kucoin": {
			const c = new Kucoin();
			const [data, book] = await Promise.all([
				c.getKlines({ symbol, type: intervals[f], startAt: since }),
				c.getOrderBookLevel20({ symbol }),
			]);
			return snapshot(
				data.data.map((r) =>
					candle([+r[0] * 1000, r[1], r[3], r[4], r[2], r[5]]),
				),
				book.data,
			);
		}
		case "coinbase": {
			const c = new Coinbase();
			const [data, book] = await Promise.all([
				c.getPublicProductCandles({
					product_id: symbol,
					start: String(since),
					end: String(Math.floor(now / 1000)),
					granularity: granularities[f],
					limit,
				}),
				c.getPublicProductBook({ product_id: symbol, limit: 20 }),
			]);
			const { bids, asks } = book.pricebook;
			return snapshot(
				data.candles.map((b) =>
					candle([+b.start * 1000, b.open, b.high, b.low, b.close, b.volume]),
				),
				{
					bids: bids.map((b) => [b.price, b.size]),
					asks: asks.map((b) => [b.price, b.size]),
				},
			);
		}
		case "hyperliquid": {
			const c = new Hyperliquid();
			const [data, book] = await Promise.all([
				c.getCandles({
					coin: symbol,
					startTime: start,
					endTime: now,
					interval: f,
				}),
				c.getOrderBook({ coin: symbol }),
			]);
			return snapshot(
				data.map((b) => candle([b.t, b.o, b.h, b.l, b.c, b.v])),
				{
					bids: book.levels[0].map((b) => [b.px, b.sz]),
					asks: book.levels[1].map((b) => [b.px, b.sz]),
				},
			);
		}
		case "kraken": {
			const c = new Kraken();
			const [data, book] = await Promise.all([
				c.getCandles({ pair: symbol, interval: minutes[f], since }),
				c.getOrderBook({ pair: symbol, count: 20 }),
			]);
			const rows = Object.values(data.result).find(
				(r) => typeof r !== "number",
			);
			if (!rows) throw Error();
			return snapshot(
				rows.map((r) => candle([r[0] * 1000, r[1], r[2], r[3], r[4], r[6]])),
				Object.values(book.result)[0],
			);
		}
		case "htx": {
			const c = new Htx();
			const [data, book] = await Promise.all([
				c.getKlines({
					symbol,
					period: f === "1h" ? "60min" : intervals[f],
					size: limit,
				}),
				c.getMarketDepth({ symbol, type: "step0", depth: 20 }),
			]);
			return snapshot(
				data.data.map((b) =>
					candle([b.id * 1000, b.open, b.high, b.low, b.close, b.amount]),
				),
				book.tick,
			);
		}
		case "binance": {
			const c = new Binance();
			const [data, book] = await Promise.all([
				c.getKlines({ symbol, interval: f, limit }),
				c.getOrderBook({ symbol, limit: 20 }),
			]);
			return snapshot(data.map(candle), book);
		}
		case "bybit": {
			const c = new Bybit();
			const [data, book] = await Promise.all([
				c.getKline({
					symbol,
					category: "spot",
					interval: `${minutes[f]}`,
					limit,
				}),
				c.getOrderbook({ symbol, category: "spot", limit: 20 }),
			]);
			return snapshot(data.result.list.map(candle), {
				bids: book.result.b,
				asks: book.result.a,
			});
		}
		case "okx": {
			const c = new Okx();
			const [data, book] = await Promise.all([
				c.getCandles({
					instId: symbol,
					bar: f === "1h" ? "1H" : f,
					limit: String(limit),
				}),
				c.getOrderBook({ instId: symbol, sz: "20" }),
			]);
			return snapshot(data.map(candle), book[0]);
		}
		case "bitget": {
			const c = new Bitget();
			const [data, book] = await Promise.all([
				c.getSpotCandles({
					symbol,
					granularity: f === "1h" ? f : intervals[f],
					limit: String(limit),
				}),
				c.getSpotOrderBookDepth({ symbol, limit: "20" }),
			]);
			return snapshot(data.data.map(candle), book.data);
		}
	}
}

async function bounded<T>(pending: Promise<T>): Promise<T> {
	let timer: NodeJS.Timeout | undefined;
	try {
		return await Promise.race([
			pending,
			new Promise<never>((_, reject) => {
				timer = setTimeout(() => reject(Error()), 15000);
			}),
		]);
	} catch {
		throw new InputError("Venue data unavailable");
	} finally {
		clearTimeout(timer);
	}
}
export async function readMarket(
	v: Venue,
	base: string,
	f: Frame,
): Promise<Market> {
	const now = Date.now(),
		step = minutes[f] * 60000;
	const { bars, bids, asks } = await bounded(fetchMarket(v, base, f, now));
	const closed = bars
		.filter((b) => b.time + step <= now)
		.sort((a, b) => a.time - b.time);
	if (
		!bids.length ||
		!asks.length ||
		[...bids, ...asks].some((row) =>
			row.some((n) => !Number.isFinite(n) || n <= 0),
		) ||
		!closed.length ||
		closed.some(
			(b, i) =>
				!Object.values(b).every(Number.isFinite) ||
				b.time % step !== 0 ||
				b.time === closed[i - 1]?.time ||
				b.volume < 0 ||
				b.low <= 0 ||
				Math.min(b.open, b.close) < b.low ||
				Math.max(b.open, b.close) > b.high,
		)
	)
		throw new InputError("Invalid market data");
	return { bars: closed, bids, asks };
}

export interface Rules {
	tick: string;
	step: string;
	minSize?: string;
	minCost?: string;
	significant?: boolean;
}
function unit(n: number | string | undefined) {
	if (n == null || !Number.isInteger(+n) || +n < 0 || +n > 24) throw Error();
	return `1e-${n}`;
}
async function metadata(v: Venue, symbol: string): Promise<Rules> {
	switch (v) {
		case "gateio": {
			const r = await new Gate().getSpotCurrencyPair({ currency_pair: symbol });
			return {
				tick: unit(r.precision),
				step: unit(r.amount_precision),
				minSize: r.min_base_amount,
				minCost: r.min_quote_amount,
			};
		}
		case "kucoin": {
			const { data: r } = await new Kucoin().getSymbol({ symbol });
			return {
				tick: r.priceIncrement,
				step: r.baseIncrement,
				minSize: r.baseMinSize,
				minCost: r.minFunds,
			};
		}
		case "coinbase": {
			const r = await new Coinbase().getPublicProduct({ product_id: symbol });
			return {
				tick: r.price_increment || r.quote_increment,
				step: r.base_increment,
				minSize: r.base_min_size,
				minCost: r.quote_min_size,
			};
		}
		case "kraken": {
			const r = Object.values(
				(await new Kraken().getAssetPairs({ pair: symbol })).result,
			)[0];
			return {
				tick: r.tick_size || unit(r.pair_decimals),
				step: unit(r.lot_decimals),
				minSize: r.ordermin,
				minCost: r.costmin,
			};
		}
		case "htx": {
			const { data } = await new Htx().getMarketSymbolsSettings();
			const r = data.find(
				(x) => x.symbol === symbol || (x.bc ?? "") + (x.qc ?? "") === symbol,
			);
			if (!r) throw Error();
			return {
				tick: unit(r.pp),
				step: unit(r.ap),
				minSize: String(r.lominoa ?? r.minoa ?? 0),
				minCost: String(r.minov ?? 0),
			};
		}
		case "hyperliquid": {
			const r = (await new Hyperliquid().getPerpMetadata()).universe.find(
				(x) => x.name === symbol,
			);
			if (!r || r.isDelisted) throw Error();
			return {
				tick: unit(6 - r.szDecimals),
				step: unit(r.szDecimals),
				minCost: "10",
				significant: true,
			};
		}
		case "binance": {
			const r = (await new Binance().getExchangeInfo({ symbol })).symbols[0]
				.filters;
			const price = r.find((x) => x.filterType === "PRICE_FILTER");
			const lot = r.find((x) => x.filterType === "LOT_SIZE");
			const cost = r.find(
				(x) => x.filterType === "NOTIONAL" || x.filterType === "MIN_NOTIONAL",
			);
			if (!price || !lot) throw Error();
			return {
				tick: String(price.tickSize),
				step: String(lot.stepSize),
				minSize: String(lot.minQty),
				minCost: String(cost?.minNotional ?? 0),
			};
		}
		case "bybit": {
			const r = (
				await new Bybit().getInstrumentsInfo({ category: "spot", symbol })
			).result.list[0];
			return {
				tick: r.priceFilter.tickSize,
				step: r.lotSizeFilter.basePrecision,
				minSize: r.lotSizeFilter.minOrderQty,
				minCost: r.lotSizeFilter.minOrderAmt,
			};
		}
		case "okx": {
			const [r] = await new Okx().getInstruments({
				instType: "SPOT",
				instId: symbol,
			});
			return { tick: r.tickSz, step: r.lotSz, minSize: r.minSz };
		}
		case "bitget": {
			const [r] = (await new Bitget().getSpotSymbolInfo({ symbol })).data;
			return {
				tick: unit(r.pricePrecision),
				step: unit(r.quantityPrecision),
				minCost: r.minTradeUSDT,
				minSize: r.minTradeAmount,
			};
		}
	}
}
export function readRules(v: Venue, base: string) {
	return bounded(metadata(v, product(v, base)));
}
