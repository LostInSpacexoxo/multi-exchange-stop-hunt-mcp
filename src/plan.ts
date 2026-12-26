import { Decimal } from "decimal.js";
import { z } from "zod";
import { InputError, product, symbol, venue } from "./model.js";
import { readRules, type Rules } from "./markets.js";

export const caps = Object.freeze({
	notional: 100,
	risk: 5,
	session: 250,
	daily: 500,
	open: 5,
});
const amount = z.number().positive().max(1e12);
export const planInput = z.strictObject({
	exchange: venue,
	symbol,
	side: z.enum(["buy", "sell"]),
	entry: amount,
	stop: amount,
	target: amount,
	quantity: amount.describe("Base asset units"),
	maxNotional: z.number().positive().max(caps.notional).default(caps.notional),
	maxRisk: z.number().positive().max(caps.risk).default(caps.risk),
});
export type PlanInput = z.input<typeof planInput>;
export const executeInput = planInput.extend({
	confirmLive: z.boolean().default(false),
});
export const cancelInput = z.strictObject({
	exchange: venue,
	symbol,
	cancelOrderId: z.string().regex(/^[A-Za-z0-9_-]{1,128}$/),
	confirmLive: z.boolean().default(false),
});
export type Execution =
	z.input<typeof executeInput> | z.input<typeof cancelInput>;

const D = Decimal.clone({ precision: 60 });
export function roundPlan(input: PlanInput, rules: Rules) {
	const p = planInput.parse(input),
		buy = p.side === "buy";
	const step = new D(rules.step),
		tick = new D(rules.tick);
	if (!step.isFinite() || !tick.isFinite() || step.lte(0) || tick.lte(0))
		throw new InputError("Invalid increments");
	function price(n: number, up: boolean) {
		const value = new D(n);
		const increment = rules.significant
			? D.max(tick, D.min(1, new D(10).pow(value.e - 4)))
			: tick;
		return value
			.div(increment)
			.toDecimalPlaces(0, up ? D.ROUND_UP : D.ROUND_DOWN)
			.mul(increment);
	}
	const entry = price(p.entry, !buy),
		stop = price(p.stop, !buy),
		target = price(p.target, buy);
	const quantity = new D(p.quantity).div(step).floor().mul(step);
	if (
		D.min(entry, stop, target, quantity).lte(0) ||
		(buy
			? !(stop.lt(entry) && entry.lt(target))
			: !(target.lt(entry) && entry.lt(stop)))
	)
		throw new InputError("Invalid rounded levels or size");
	const notional = quantity.mul(entry),
		risk = quantity.mul(entry.minus(stop).abs());
	if (notional.gt(p.maxNotional) || risk.gt(p.maxRisk))
		throw new InputError("Notional or risk cap exceeded");
	if (quantity.lt(rules.minSize || 0) || notional.lt(rules.minCost || 0))
		throw new InputError("Below venue minimum");
	return {
		exchange: p.exchange,
		symbol: p.symbol,
		product: product(p.exchange, p.symbol),
		type: "limit" as const,
		side: p.side,
		entry: entry.toFixed(),
		quantity: quantity.toFixed(),
		stop: stop.toFixed(),
		target: target.toFixed(),
		notional: notional.toFixed(),
		risk: risk.toFixed(),
		dryRun: true,
	};
}
export type Plan = ReturnType<typeof roundPlan>;
export async function planReclaimOrder(input: PlanInput, fixture = false) {
	const p = planInput.parse(input);
	return roundPlan(
		p,
		fixture
			? { tick: "0.01", step: "0.001" }
			: await readRules(p.exchange, p.symbol),
	);
}
