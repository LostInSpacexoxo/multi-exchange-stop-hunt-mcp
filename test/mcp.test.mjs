import { test } from "node:test";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import assert from "node:assert/strict";
import { session } from "./session.mjs";
import { venues } from "../dist/index.js";
const plan = {
	exchange: "binance",
	symbol: "BTC",
	side: "buy",
	entry: 100,
	quantity: 0.2,
	stop: 99,
	target: 102,
};
const write = "execute_reclaim_order";
for (const mode of ["stdio", "http"]) {
	test(`${mode} initialization, schemas, fixtures, error responses and shutdown`, async () => {
		await session(
			mode,
			async (call, tools, url) => {
				for (const t of tools) {
					assert.deepEqual(t.annotations, {
						readOnlyHint: t.name !== write,
						destructiveHint: t.name === write,
						idempotentHint: t.name !== write,
						openWorldHint: t.name !== "list_supported_exchanges",
					});
					assert.equal(t.inputSchema.type, "object");
					assert.equal(t.inputSchema.additionalProperties, false);
					assert.doesNotMatch(
						JSON.stringify(t.inputSchema),
						/apiKey|secret|passphrase/i,
					);
				}
				const schema = (name) => tools.find((t) => t.name === name).inputSchema;
				assert.equal(schema(write).properties.confirmLive.default, false);
				assert.equal(
					schema("plan_reclaim_order").properties.maxRisk.maximum,
					5,
				);
				assert.deepEqual(
					schema("scan_stop_hunts").properties.exchanges.items.enum,
					venues,
				);
				assert.equal(
					(await call("list_supported_exchanges")).exchanges.length,
					10,
				);
				const data = await call("scan_stop_hunts");
				assert.ok(data.fixture);
				const comparison = await call("compare_venue_wicks", {
					exchanges: ["binance", "htx"],
					recent: 1,
				});
				assert.equal(
					comparison.comparisons[0].longestUpper.exchange,
					"binance",
				);
				assert.equal(comparison.comparisons[0].coverage, 2);
				assert.equal(data.sweeps[0].confirmations, 9);
				assert.equal(
					(await call("compare_venue_wicks", { exchanges: ["binance", "htx"] }))
						.sweeps[0].scope,
					"isolated",
				);
				assert.equal(
					(
						await call("inspect_liquidity_levels", {
							exchange: "binance",
							symbol: "BTC",
						})
					).high.price,
					102,
				);
				assert.equal((await call("plan_reclaim_order", plan)).risk, "0.2");
				assert.ok((await call(write, plan)).dryRun);
				assert.ok((await call(write, { ...plan, confirmLive: true })).dryRun);
				await call(write, { ...plan, apiKey: "forbidden" }, true);
				await call(write, { ...plan, quantity: 100 }, true);
				await call("scan_stop_hunts", { exchanges: ["invalid"] }, true);
				await call("unknown", {}, true);
				if (url)
					assert.equal(
						(
							await fetch(url, {
								headers: { origin: "https://example.invalid" },
							})
						).status,
						403,
					);
			},
			{ flags: ["--fixture"] },
		);
	});
	for (const group of [venues.slice(0, 5), venues.slice(5)])
		test(`${mode} signed mocks ${group.join(", ")}`, async () => {
			const root = mkdtempSync(join(tmpdir(), "session-"));
			const log = join(root, "log");
			try {
				await session(
					mode,
					async (call) => {
						assert.ok((await call(write, plan)).dryRun);
						for (const exchange of group) {
							const r = await call(write, {
								...plan,
								exchange,
								confirmLive: true,
							});
							assert.equal(r.dryRun, false);
							assert.ok(r.orderId);
						}
						await call(write, { ...plan, confirmLive: true }, true);
						await call(
							write,
							{
								exchange: "bybit",
								symbol: "BTC",
								cancelOrderId: "9999",
								confirmLive: true,
							},
							true,
						);
					},
					{
						flags: ["--live"],
						env: { STOP_HUNT_STATE_DIR: root, MOCK_LOG: log },
						mock: true,
					},
				);
				const records = readFileSync(log, "utf8")
					.trim()
					.split("\n")
					.map((line) => JSON.parse(line));
				const orders = records.filter(
					(r) =>
						r.method === "POST" &&
						r.pathname !== "/info" &&
						r.type !== "setReferrer",
				);
				assert.equal(orders.length, 5);
				assert.ok(orders.every((r) => r.signed && r.attribution));
			} finally {
				rmSync(root, { recursive: true, force: true });
			}
		});
}
