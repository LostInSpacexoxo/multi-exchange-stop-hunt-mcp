import { test } from "node:test";
import assert from "node:assert/strict";
import nock from "nock";
import { venues, readMarket } from "../dist/index.js";

nock.disableNetConnect();
const time = Date.UTC(2025, 0, 1),
	seconds = time / 1000;
const book = { bids: [["99", "2"]], asks: [["101", "3"]] };
const row = [time, "100", "102", "98", "101", "7"];
const bars = [...row];
const raw = {
	gateio: [
		[[String(seconds), "700", "101", "102", "98", "100", "7", true]],
		book,
	],
	kucoin: [
		{
			code: "200000",
			data: [[String(seconds), "100", "101", "102", "98", "7", "700"]],
		},
		{ code: "200000", data: book },
	],
	kraken: [
		{
			error: [],
			result: {
				last: seconds,
				XXBTZUSD: [[seconds, "100", "102", "98", "101", "99", "7", 2]],
			},
		},
		{ error: [], result: { XXBTZUSD: book } },
	],
	coinbase: [
		{
			candles: [
				{
					start: String(seconds),
					open: "100",
					high: "102",
					low: "98",
					close: "101",
					volume: "7",
				},
			],
		},
		{
			pricebook: {
				bids: [{ price: "99", size: "2" }],
				asks: [{ price: "101", size: "3" }],
			},
		},
	],
	htx: [
		{
			status: "ok",
			data: [
				{
					id: seconds,
					open: 100,
					high: 102,
					low: 98,
					close: 101,
					amount: 7,
					vol: 700,
				},
			],
		},
		{ status: "ok", tick: book },
	],
	hyperliquid: [
		[{ t: time, o: "100", h: "102", l: "98", c: "101", v: "7" }],
		{ levels: [[{ px: "99", sz: "2" }], [{ px: "101", sz: "3" }]] },
	],
	binance: [[[Date.now(), ...row.slice(1)], bars], book],
	bybit: [
		{ retCode: 0, result: { list: [row] } },
		{ retCode: 0, result: { b: book.bids, a: book.asks } },
	],
	okx: [
		{ code: "0", msg: "", data: [row] },
		{ code: "0", msg: "", data: [book] },
	],
	bitget: [
		{ code: "00000", data: [row] },
		{ code: "00000", data: book },
	],
};
for (const venue of venues)
	test(`${venue} normalizes public OHLCV and L2`, async () => {
		const paths = [];
		const scope = nock(/^https:\/\//)
			.intercept(/.*/, venue === "hyperliquid" ? "POST" : "GET")
			.times(venue === "hyperliquid" ? 5 : 2)
			.reply(200, async (req) => {
				const path = new URL(req.url).pathname;
				paths.push(path);
				const type =
					req.method === "POST" ? (await req.json()).type : undefined;
				if (type === "allPerpMetas")
					return [{ universe: [{ name: "BTC", szDecimals: 4 }] }];
				if (type === "spotMeta") return { tokens: [], universe: [] };
				if (type === "perpDexs") return [null];
				const candle =
					/candle|kline|ohlc/i.test(path) || type === "candleSnapshot";
				return raw[venue][candle ? 0 : 1];
			});
		const market = await readMarket(venue, "BTC", "5m");
		assert.ok(scope.isDone());
		if (venue === "coinbase")
			assert.ok(paths.every((path) => path.includes("/market/")));
		assert.deepEqual(market, {
			bars: [{ time, open: 100, high: 102, low: 98, close: 101, volume: 7 }],
			bids: [[99, 2]],
			asks: [[101, 3]],
		});
	});
