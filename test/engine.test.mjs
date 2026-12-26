import { test } from "node:test";
import assert from "node:assert/strict";
import { detect, inspect, toCSV, analyze, fixture } from "../dist/index.js";
const bars = Array.from({ length: 5 }, (_, i) => ({
	time: i * 60000,
	open: 99,
	high: 100,
	low: 98,
	close: 99,
	volume: 10 + i,
}));
const signal = {
	time: 300000,
	open: 99,
	high: 102,
	low: 99,
	close: 99.5,
	volume: 20,
};
const params = {
	lookback: 5,
	recent: 1,
	minExcursionBps: 10,
	minWickRatio: 2,
	minVolumeZ: 2,
};
test("upper sweep uses only preceding window and returns fade levels", () => {
	const [hit] = detect([...bars, signal], params);
	assert.equal(hit.excursionBps, 200);
	assert.equal(hit.reclaimBps, 50);
	assert.equal(hit.wickToBody, 5);
	assert.equal(hit.volumeZ, 5.6569);
	assert.ok(hit.severity > 0 && hit.severity <= 100);
	assert.deepEqual(hit.levels, {
		side: "sell",
		entry: 100,
		stop: 102,
		target: 98,
	});
	for (const patch of [
		{ high: 100.01 },
		{ close: 100 },
		{ volume: 12 },
		{ open: 97 },
		{ time: 360000 },
	]) {
		assert.deepEqual(
			detect([...bars, { ...signal, ...patch }], params, 60000),
			[],
		);
	}
});
test("lower sweep, doji and flat variance have finite scores", () => {
	const [hit] = detect(
		[
			...bars.map((b) => ({ ...b, volume: 10 })),
			{ ...signal, high: 99, close: 99, low: 96 },
		],
		params,
	);
	assert.equal(hit.levels.side, "buy");
	assert.ok(Number.isFinite(hit.severity));
	assert.equal(hit.wickToBody, null);
	assert.equal(hit.volumeZ, null);
});
test("book depth and clustered touches", () => {
	const l = inspect(
		{
			bars,
			bids: [
				[98, 1],
				[97, 2],
			],
			asks: [
				[100, 2],
				[101, 3],
			],
		},
		5,
		10,
	);
	assert.equal(l.high.touches, 5);
	assert.equal(l.high.depth, 5);
	assert.equal(l.low.depth, 3);
});
test("cross-venue grouping, isolation and redaction", async () => {
	const input = {
		exchanges: ["binance", "bybit", "kraken"],
		symbols: ["BTC"],
		timeframes: ["1m", "5m"],
	};
	const result = await analyze(input, async (v, ...args) => {
		if (v === "kraken") throw Error("private details");
		return fixture(v, ...args);
	});
	assert.equal(result.errors.length, 2);
	assert.doesNotMatch(JSON.stringify(result), /private details/);
	assert.equal(result.sweeps.length, 4);
	assert.ok(result.sweeps.every((s) => s.confirmations === 2));
});
test("CSV quotes fields and escapes spreadsheet formulas", () => {
	for (const prefix of ["=", "+", "-", "@", "\t", "\r", "\n", "  ="])
		assert.ok(toCSV([{ x: `${prefix}a,"b` }]).includes(`"'${prefix}a,""b"`));
});
test("a gapped peer cannot establish isolation, and duplicate jobs count once", async () => {
	const result = await analyze(
		{ exchanges: ["binance", "bybit", "binance"] },
		async (...args) => {
			const m = await fixture(...args);
			if (args[0] === "bybit") m.bars.splice(-2, 1);
			return m;
		},
	);
	assert.equal(result.sweeps.length, 1);
	assert.equal(result.sweeps[0].coverage, 1);
	assert.equal(result.sweeps[0].scope, "unconfirmed");
});
test("the excursion threshold is inclusive, the wick threshold is strict", () => {
	const exact = { ...signal, high: 100.05, open: 99.45 };
	assert.equal(
		detect([...bars, exact], { ...params, minExcursionBps: 5 }).length,
		1,
	);
	assert.equal(
		detect([...bars, signal], { ...params, minWickRatio: 5 }).length,
		0,
	);
});
test("inspection includes closer swing clusters inside the window extremes", () => {
	const market = {
		bars: [105, 99, 102, 100, 102.01, 99].map((high) => ({ ...bars[0], high })),
		asks: [
			[100, 2],
			[103, 3],
		],
		bids: [[99, 1]],
	};
	const zones = inspect(market, 6, 10);
	assert.equal(zones.high.price, 105);
	assert.equal(zones.swingHighs.length, 1);
	assert.equal(zones.swingHighs[0].touches, 2);
	assert.equal(zones.swingHighs[0].depth, 3);
});
