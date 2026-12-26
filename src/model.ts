import { z } from "zod";
export const venues = [
	"gateio",
	"kucoin",
	"coinbase",
	"hyperliquid",
	"kraken",
	"htx",
	"binance",
	"bybit",
	"okx",
	"bitget",
] as const;
export type Venue = (typeof venues)[number];
export const frames = ["1m", "5m", "15m", "1h"] as const;
export type Frame = (typeof frames)[number];
export const minutes = { "1m": 1, "5m": 5, "15m": 15, "1h": 60 } as const;
export const venue = z.enum(venues);
export const symbol = z
	.string()
	.regex(/^[A-Z0-9]{2,12}$/)
	.describe("Base asset only, e.g. BTC");
export const timeframe = z.enum(frames);
export const lookback = z.number().int().min(5).max(100).default(20);
export const scanInput = z.strictObject({
	exchanges: z
		.array(venue)
		.min(1)
		.max(10)
		.default([...venues]),
	symbols: z.array(symbol).min(1).max(5).default(["BTC"]),
	timeframes: z.array(timeframe).min(1).max(4).default(["5m"]),
	lookback,
	recent: z.number().int().min(1).max(10).default(3),
	minExcursionBps: z.number().positive().max(10000).default(5),
	minWickRatio: z.number().nonnegative().max(1000).default(2),
	minVolumeZ: z.number().nonnegative().max(100).default(2),
});
export const inspectInput = z.strictObject({
	exchange: venue,
	symbol,
	timeframe: timeframe.default("5m"),
	lookback,
	clusterBps: z.number().nonnegative().max(500).default(10),
});
export type Scan = z.input<typeof scanInput>;
export interface Bar {
	time: number;
	open: number;
	high: number;
	low: number;
	close: number;
	volume: number;
}
export type Level = [price: number, size: number];
export interface Market {
	bars: Bar[];
	bids: Level[];
	asks: Level[];
}
export type Reader = (
	exchange: Venue,
	symbol: string,
	timeframe: Frame,
) => Promise<Market>;
export class InputError extends Error {}
export function product(v: Venue, base: string) {
	switch (v) {
		case "kraken":
			return (base === "BTC" ? "XBT" : base) + "USD";
		case "coinbase":
			return base + "-USD";
		case "hyperliquid":
			return base;
		case "gateio":
			return base + "_USDT";
		case "okx":
		case "kucoin":
			return base + "-USDT";
		case "htx":
			return base.toLowerCase() + "usdt";
		default:
			return base + "USDT";
	}
}
export const capabilities = venues.map((exchange) => ({
	exchange,
	market: exchange === "hyperliquid" ? "perpetual" : "spot",
	example: product(exchange, "BTC"),
	timeframes: frames,
	keyless: ["ohlcv", "l2", "increments"],
	orders: ["limit", "cancel_owned"],
}));
