import { test } from "node:test";
import assert from "node:assert/strict";
import { roundPlan, createExecutor } from "../dist/index.js";
const plan = {
	exchange: "bybit",
	symbol: "BTC",
	side: "buy",
	entry: 100.04,
	stop: 98,
	target: 102,
	quantity: 0.201,
};
const rules = { tick: "0.05", step: "0.01" };
test("directional tick and lot rounding, notional and stop risk", () => {
	const p = roundPlan(plan, rules);
	assert.equal(p.entry, "100");
	assert.equal(p.quantity, "0.2");
	assert.equal(p.risk, "0.4");
	assert.equal(p.notional, "20");
	assert.equal(
		roundPlan({ ...plan, side: "sell", stop: 101, target: 97 }, rules).entry,
		"100.05",
	);
	assert.equal(
		roundPlan(
			{ ...plan, entry: 100.123 },
			{ tick: "0.0001", step: "0.01", significant: true },
		).entry,
		"100.12",
	);
	for (const patch of [
		{ quantity: 1.02 },
		{ quantity: 0.001 },
		{ stop: 100 },
		{ stop: 40 },
		{ maxRisk: 0.3 },
		{ maxNotional: 10 },
		{ maxNotional: 101 },
		{ apiKey: "forbidden" },
	])
		assert.throws(() => roundPlan({ ...plan, ...patch }, rules));
	assert.throws(() => roundPlan(plan, { ...rules, minSize: "0.21" }));
});
test("fixtures never submit, even if all flags are set", async () => {
	const execute = createExecutor({ fixture: true, live: true });
	assert.ok((await execute({ ...plan, confirmLive: true })).dryRun);
	await assert.rejects(execute({ ...plan, confirmLive: "true" }));
});
test("missing environment blocks live execution before any requests", async () => {
	delete process.env.BYBIT_API_KEY;
	await assert.rejects(
		createExecutor({ live: true })({ ...plan, confirmLive: true }),
		/credential/,
	);
});
