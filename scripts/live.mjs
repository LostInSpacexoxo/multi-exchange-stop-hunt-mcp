import { execFileSync } from "node:child_process";
import assert from "node:assert/strict";
import { session } from "../test/session.mjs";
if (process.env.RUN_LIVE_TESTS !== "1") {
	console.error(
		"Public network tests disabled. Set RUN_LIVE_TESTS=1 to opt in.",
	);
	process.exit(1);
}
execFileSync("npm", ["run", "build"], { stdio: "inherit" });
const { venues, readMarket, readRules, roundPlan } = await import(
	"../dist/index.js"
);
for (const exchange of venues) {
	try {
		const { bars, bids, asks } = await readMarket(exchange, "BTC", "5m");
		const rules = await readRules(exchange, "BTC");
		assert.ok(bars.length >= 23 && bids[0][0] > 0 && asks[0][0] > 0);
		const entry = asks[0][0];
		roundPlan(
			{
				exchange,
				symbol: "BTC",
				side: "buy",
				entry,
				quantity: 50 / entry,
				stop: entry * 0.99,
				target: entry * 1.01,
			},
			rules,
		);
		console.log("PASS", exchange, bars.length, "closed bars, L2, increments");
	} catch {
		console.error("FAIL", exchange, "public candles, depth or product rules");
		process.exitCode = 1;
	}
}
for (const mode of ["stdio", "http"]) {
	try {
		await session(mode, async (call) => {
			for (const name of ["scan_stop_hunts", "compare_venue_wicks"]) {
				const result = await call(name);
				assert.equal(result.fixture, false);
				const failed = venues.filter(
					(v) => !result.markets.some((m) => m.exchange === v),
				);
				console.log(
					failed.length ? "FAIL" : "PASS",
					mode,
					name,
					"missing",
					failed,
				);
				if (failed.length) process.exitCode = 1;
			}
		});
	} catch {
		console.error("FAIL", mode, "MCP session");
		process.exitCode = 1;
	}
}
