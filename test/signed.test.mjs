import { captures } from "./mock.mjs";
import { test, after } from "node:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import assert from "node:assert/strict";
import { createExecutor, venues } from "../dist/index.js";
const root = mkdtempSync(join(tmpdir(), "order-"));
after(() => rmSync(root, { recursive: true, force: true }));
const plan = {
	symbol: "BTC",
	side: "buy",
	entry: 100,
	quantity: 0.2,
	stop: 99,
	target: 102,
	confirmLive: true,
};
const attribution = {
	gateio: "gateapinode",
	kucoin: "NODESDK",
	coinbase: /^cbnode/,
	kraken: "AA56 N84G TOOP ELJQ",
	htx: /^AA8568bd0c/,
	binance: /^x-C5MUFJUJ/,
	bybit: "bybitapinode",
	okx: "159881cb7207BCDE",
	bitget: "hbnni",
	hyperliquid: { b: "0x72f1ad41b790228c4bc4c08eb1e007bf6e4448c2", f: 100 },
};
for (const exchange of venues)
	test(`${exchange} signs with native attribution`, async () => {
		process.env.STOP_HUNT_STATE_DIR = join(root, exchange);
		captures.length = 0;
		try {
			const result = await createExecutor({ live: true })({
				...plan,
				exchange,
			});
			assert.equal(result.dryRun, false);
			const record = captures.find(
				(r) =>
					r.method === "POST" &&
					(exchange !== "hyperliquid" || r.type === "order"),
			);
			assert.ok(record.signed);
			const expected = attribution[exchange];
			if (expected instanceof RegExp)
				assert.match(record.attribution, expected);
			else assert.deepEqual(record.attribution, expected);
			if (exchange === "htx") assert.equal(captures[0].filter, false);
			if (exchange === "hyperliquid")
				assert.ok(
					captures.some(
						(r) =>
							r.type === "setReferrer" &&
							r.attribution === "SIEBLY" &&
							r.signed,
					),
				);
		} catch (e) {
			console.log(captures);
			throw e;
		}
	});
test("live switches are independent and ownership survives restart", async () => {
	process.env.STOP_HUNT_STATE_DIR = join(root, "owned");
	const p = { ...plan, exchange: "binance" };
	const send = createExecutor({ live: true });
	captures.length = 0;
	assert.ok((await createExecutor()(p)).dryRun);
	assert.ok((await send({ ...p, confirmLive: false })).dryRun);
	assert.ok(captures.every((r) => r.method === "GET"));
	const { orderId } = await send(p);
	const cancel = {
		exchange: "binance",
		symbol: "BTC",
		cancelOrderId: orderId,
		confirmLive: true,
	};
	await assert.rejects(send({ ...cancel, symbol: "ETH" }), /owned/);
	await assert.rejects(send({ ...cancel, cancelOrderId: "0" }), /owned/);
	assert.equal(
		(await createExecutor({ live: true })(cancel)).cancelRequested,
		orderId,
	);
	await assert.rejects(send(cancel), /owned/);
});
test("concurrent session limits, daily and open reservations persist", async () => {
	const p = { ...plan, exchange: "binance", quantity: 1 };
	const create = () => createExecutor({ live: true });
	process.env.STOP_HUNT_STATE_DIR = join(root, "caps");
	const send = create();
	const results = await Promise.allSettled([send(p), send(p), send(p)]);
	assert.equal(results.filter((r) => r.status === "fulfilled").length, 2);
	assert.match(results.find((r) => r.reason).reason.message, /Session/);
	for (let i = 0; i < 3; i++) await create()(p);
	await assert.rejects(create()(p), /Daily/);
	process.env.STOP_HUNT_STATE_DIR = join(root, "open");
	for (let i = 0; i < 5; i++) await create()({ ...p, quantity: 0.1 });
	await assert.rejects(create()(p), /Open/);
});
test("acknowledged but unconfirmed cancellation keeps the open-order reservation", async () => {
	process.env.STOP_HUNT_STATE_DIR = join(root, "ack");
	const send = createExecutor({ live: true });
	const p = { ...plan, exchange: "bybit" };
	const { orderId } = await send(p);
	const result = await send({
		exchange: p.exchange,
		symbol: p.symbol,
		cancelOrderId: orderId,
		confirmLive: true,
	});
	assert.equal(result.state, "cancel_requested");
	for (let i = 0; i < 4; i++) await send(p);
	await assert.rejects(send(p), /Open/);
});
