import { Decimal } from "decimal.js";
import {
	type Bar,
	type Market,
	type Reader,
	type Scan,
	scanInput,
	minutes,
	product,
	InputError,
} from "./model.js";
import { readMarket } from "./markets.js";
const round = (n: number) => Number(n.toFixed(4));
type Settings = Pick<
	ReturnType<typeof scanInput.parse>,
	"lookback" | "recent" | "minVolumeZ" | "minExcursionBps" | "minWickRatio"
>;
function extremes(bars: Bar[]) {
	return {
		high: Math.max(...bars.map((b) => b.high)),
		low: Math.min(...bars.map((b) => b.low)),
	};
}

function contiguous(window: Bar[], end: number, interval: number) {
	return window.every(
		(b, i) => b.time === end - (window.length - i) * interval,
	);
}

export function detect(bars: Bar[], settings: Settings, interval?: number) {
	const { lookback, recent, minVolumeZ, minExcursionBps, minWickRatio } =
		settings;
	const hits = [];
	for (let i = Math.max(lookback, bars.length - recent); i < bars.length; i++) {
		const window = bars.slice(i - lookback, i);
		const b = bars[i];
		if (interval && !contiguous(window, b.time, interval)) continue;
		const range = extremes(window);
		if (b.close <= range.low || b.close >= range.high) continue;
		const mean = window.reduce((s, x) => s + x.volume, 0) / lookback;
		const sigma = Math.sqrt(
			window.reduce((s, x) => s + (x.volume - mean) ** 2, 0) / lookback,
		);
		const z = sigma
			? (b.volume - mean) / sigma
			: b.volume > mean
				? Infinity
				: 0;
		if (z < minVolumeZ) continue;
		for (const direction of ["high", "low"] as const) {
			const upper = direction === "high";
			const sign = upper ? 1 : -1;
			const entry = range[direction],
				stop = b[direction];
			const excursion = new Decimal(stop)
				.minus(entry)
				.times(sign * 10000)
				.div(entry)
				.toNumber();
			const body = new Decimal(b.open).minus(b.close).abs();
			const edge = upper
				? Math.max(b.close, b.open)
				: Math.min(b.close, b.open);
			const ratio = new Decimal(stop).minus(edge).abs().div(body).toNumber();
			if (excursion < minExcursionBps || !(ratio > minWickRatio)) continue;
			const reclaim = (sign * (entry - b.close) * 10000) / entry;
			const severity = Math.round(
				Math.min(30, excursion) +
					Math.min(20, reclaim) +
					Math.min(25, ratio * 5) +
					Math.min(25, z * 5),
			);
			hits.push({
				time: b.time,
				direction,
				excursionBps: round(excursion),
				reclaimBps: round(reclaim),
				wickToBody: Number.isFinite(ratio) ? round(ratio) : null,
				volumeZ: Number.isFinite(z) ? round(z) : null,
				severity,
				levels: {
					side: upper ? ("sell" as const) : ("buy" as const),
					entry,
					stop,
					target: upper ? range.low : range.high,
				},
			});
		}
	}
	return hits;
}
export function inspect(
	{ bars, bids, asks }: Market,
	lookback: number,
	clusterBps: number,
) {
	if (bars.length < lookback) throw new InputError("Insufficient candles");
	const window = bars.slice(-lookback);
	type Side = "high" | "low";
	function near(value: number, price: number) {
		return new Decimal(value)
			.minus(price)
			.abs()
			.times(10000)
			.lte(new Decimal(price).times(clusterBps));
	}
	function zone(side: Side, price = extremes(window)[side]) {
		const touches = window.filter((b) => near(b[side], price)).length;
		const depth = (side === "high" ? asks : bids).reduce(
			(sum, [p, q]) =>
				sum + ((side === "high" ? p >= price : p <= price) ? q : 0),
			0,
		);
		return { price, touches, clustered: touches >= 2, depth };
	}
	function swings(side: Side) {
		const sign = side === "high" ? 1 : -1;
		const top = side === "high" ? asks[0][0] : bids[0][0];
		const pivots = window
			.slice(1, -1)
			.filter(
				(b, i) =>
					(b[side] - top) * sign >= 0 &&
					(b[side] - window[i][side]) * sign > 0 &&
					(b[side] - window[i + 2][side]) * sign >= 0,
			)
			.map((b) => b[side])
			.sort((a, b) => sign * (a - b));
		const prices: number[] = [];
		for (const price of pivots) {
			if (!prices.some((p) => near(price, p))) prices.push(price);
			if (prices.length === 3) break;
		}
		return prices.map((price) => zone(side, price));
	}
	return {
		swingHighs: swings("high"),
		swingLows: swings("low"),
		high: zone("high"),
		low: zone("low"),
		bid: bids[0][0],
		ask: asks[0][0],
	};
}
const unique = <T>(a: T[]) => Array.from(new Set(a));
export async function analyze(input: Scan = {}, read: Reader = readMarket) {
	const settings = scanInput.parse(input);
	const jobs = unique(settings.symbols).flatMap((symbol) =>
		unique(settings.timeframes).flatMap((timeframe) =>
			unique(settings.exchanges).map((exchange) => ({
				symbol,
				timeframe,
				exchange,
			})),
		),
	);
	if (jobs.length > 40) throw new InputError("At most 40 market combinations");
	async function run(job: (typeof jobs)[number]) {
		const { exchange, symbol, timeframe } = job;
		try {
			const market = await read(exchange, symbol, timeframe);
			const duration = minutes[timeframe] * 60000;
			const bars = market.bars;
			if (bars.length < settings.lookback + settings.recent) throw Error();
			const last = bars.at(-1) as Bar;
			const comparable = bars.slice(-settings.recent).flatMap((b, i) => {
				const start = bars.length - settings.recent + i - settings.lookback;
				const window = bars.slice(start, start + settings.lookback);
				if (!contiguous(window, b.time, duration)) return [];
				return [
					{
						...job,
						time: b.time,
						high: b.high,
						low: b.low,
						upperBps: round(
							((b.high - Math.max(b.open, b.close)) * 10000) / b.close,
						),
						lowerBps: round(
							((Math.min(b.open, b.close) - b.low) * 10000) / b.close,
						),
					},
				];
			});
			const hits = detect(bars, settings, duration).map((hit) => ({
				...job,
				...hit,
			}));
			return {
				comparable,
				summary: {
					...job,
					product: product(exchange, symbol),
					bid: market.bids[0][0],
					ask: market.asks[0][0],
					time: last.time,
					...extremes(bars.slice(-settings.recent)),
					upperWick: last.high - Math.max(last.open, last.close),
					lowerWick: Math.min(last.open, last.close) - last.low,
				},
				hits,
			};
		} catch {
			return {
				error: { ...job, message: "Market data unavailable or insufficient" },
			};
		}
	}
	const results = [];
	for (let i = 0; i < jobs.length; i += 10)
		results.push(...(await Promise.all(jobs.slice(i, i + 10).map(run))));
	const markets = results.flatMap((r) => (r.summary ? [r.summary] : []));
	const errors = results.flatMap((r) => (r.error ? [r.error] : []));
	const hits = results.flatMap((r) => r.hits ?? []);
	const comparable = results.flatMap((r) => r.comparable ?? []);
	const sweeps = hits.map((hit) => {
		const confirmations = hits.filter(
			(h) =>
				h.symbol === hit.symbol &&
				h.timeframe === hit.timeframe &&
				h.direction === hit.direction &&
				h.time === hit.time,
		).length;
		const coverage = comparable.filter(
			(m) =>
				m.symbol === hit.symbol &&
				m.timeframe === hit.timeframe &&
				m.time === hit.time,
		).length;
		return {
			...hit,
			confirmations,
			coverage,
			scope:
				confirmations > 1
					? "multi-venue"
					: coverage > 1
						? "isolated"
						: "unconfirmed",
		};
	});
	return { markets, sweeps, errors, comparable };
}

export function compareWicks(
	bars: Awaited<ReturnType<typeof analyze>>["comparable"],
) {
	const groups = new Map<string, typeof bars>();
	for (const b of bars) {
		const key = JSON.stringify([b.symbol, b.timeframe, b.time]);
		const group = groups.get(key) ?? [];
		group.push(b);
		groups.set(key, group);
	}
	return Array.from(groups.values(), (rows) => {
		const { symbol, timeframe, time } = rows[0];
		const upper = rows.reduce((a, b) => (a.upperBps > b.upperBps ? a : b));
		const lower = rows.reduce((a, b) => (a.lowerBps > b.lowerBps ? a : b));
		return {
			symbol,
			timeframe,
			time,
			coverage: rows.length,
			longestUpper: { exchange: upper.exchange, bps: upper.upperBps },
			longestLower: { exchange: lower.exchange, bps: lower.lowerBps },
		};
	});
}

export const fixture: Reader = async (exchange, _symbol, frame) => {
	const step = minutes[frame] * 60000;
	const bars = Array.from({ length: 120 }, (_, i) => ({
		time: Date.UTC(2025, 0, 1) + (i - 119) * step,
		open: 99,
		high: 100,
		low: 98,
		close: 99,
		volume: 10 + (i % 5),
	}));
	Object.assign(bars[119], {
		high: exchange === "htx" ? 100 : 102,
		close: 99.5,
		volume: 30,
	});
	return {
		bars,
		bids: [
			[99.4, 2],
			[98, 1],
		],
		asks: [
			[99.6, 2],
			[100, 3],
		],
	};
};

export function toCSV(rows: Record<string, unknown>[]) {
	const keys = unique(rows.flatMap((r) => Object.keys(r)));
	function cell(value: unknown) {
		const s =
			value == null
				? ""
				: typeof value === "object"
					? JSON.stringify(value)
					: String(value);
		return (
			'"' +
			(/^(?:\s*[=+@-]|[\t\r\n])/.test(s) ? "'" : "") +
			s.replaceAll('"', '""') +
			'"'
		);
	}
	return [keys, ...rows.map((row) => keys.map((k) => row[k]))]
		.map((row) => row.map(cell).join(","))
		.join("\r\n");
}
