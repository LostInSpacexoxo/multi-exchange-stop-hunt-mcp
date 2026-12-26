import { randomUUID, createHash } from "node:crypto";
import { mkdirSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import type { DatabaseSync } from "node:sqlite";
import { Decimal } from "decimal.js";
import { broker } from "./trade.js";
import { InputError } from "./model.js";
import {
	planReclaimOrder,
	caps,
	executeInput,
	cancelInput,
	type Execution,
	type Plan,
} from "./plan.js";

const Cost = Decimal.clone({ precision: 60 });
function reserve(
	db: DatabaseSync,
	plan: Plan,
	session: string,
	account: string,
) {
	db.exec("BEGIN IMMEDIATE");
	const day = new Date().toISOString().slice(0, 10);
	try {
		const rows = db
			.prepare(
				"SELECT session,day,cost,state FROM orders WHERE session=? OR day=? OR state != ?",
			)
			.all(session, day, "closed");
		const cost = (key: string, value: string) =>
			rows
				.filter((r) => r[key] === value)
				.reduce((sum, r) => sum.plus(String(r.cost)), new Cost(plan.notional));
		if (cost("session", session).gt(caps.session))
			throw new InputError("Session cap exceeded");
		if (cost("day", day).gt(caps.daily))
			throw new InputError("Daily cap exceeded");
		if (rows.filter((r) => r.state !== "closed").length >= caps.open)
			throw new InputError("Open order cap exceeded");
		const id = randomUUID();
		db.prepare("INSERT INTO orders VALUES (?,?,?,?,?,?,?,NULL,'pending')").run(
			id,
			session,
			day,
			plan.notional,
			plan.exchange,
			plan.symbol,
			account,
		);
		db.exec("COMMIT");
		return id;
	} catch (e) {
		db.exec("ROLLBACK");
		throw e;
	}
}

export interface Options {
	live?: boolean;
	fixture?: boolean;
}
export function createExecutor({
	live = false,
	fixture = false,
}: Options = {}) {
	const session = randomUUID();
	return async function execute(input: Execution) {
		const p =
			"cancelOrderId" in input
				? cancelInput.parse(input)
				: executeInput.parse(input);
		const { confirmLive, ...order } = p;
		const send = live === true && confirmLive && !fixture;
		if (!send) {
			if ("cancelOrderId" in order) return { ...p, dryRun: true };
			return planReclaimOrder(order, fixture);
		}
		let db: DatabaseSync | undefined;
		try {
			const client = broker(p.exchange, p.symbol);
			const prefix = p.exchange.toUpperCase();
			const account = createHash("sha256")
				.update(
					JSON.stringify([
						process.env[
							prefix +
								(p.exchange === "hyperliquid" ? "_PRIVATE_KEY" : "_API_KEY")
						],
						process.env[`${prefix}_ACCOUNT_ID`],
					]),
				)
				.digest("hex");
			const dir =
				process.env.STOP_HUNT_STATE_DIR ||
				join(homedir(), ".multi-exchange-stop-hunt");
			mkdirSync(dir, { recursive: true, mode: 0o700 });
			const { DatabaseSync } = await import("node:sqlite");
			db = new DatabaseSync(join(dir, "orders.sqlite"));
			db.exec(`PRAGMA busy_timeout=5000;
 CREATE TABLE IF NOT EXISTS orders (
 id TEXT PRIMARY KEY, session TEXT NOT NULL, day TEXT NOT NULL, cost TEXT NOT NULL,
 exchange TEXT NOT NULL, symbol TEXT NOT NULL, account TEXT NOT NULL, orderId TEXT,
 state TEXT NOT NULL, UNIQUE(exchange,symbol,account,orderId))`);
			if ("cancelOrderId" in order) {
				const id = order.cancelOrderId;
				const row = db
					.prepare(
						"SELECT id FROM orders WHERE exchange=? AND symbol=? AND account=? AND orderId=? AND state='open'",
					)
					.get(p.exchange, p.symbol, account, id);
				if (!row) throw new InputError("No matching owned open order");
				const result = await client.cancel(id);
				if (!result) throw Error();
				// An acknowledgement alone does not establish that the order has left the book.
				const state = result === "closed" ? "closed" : "cancel_requested";
				db.prepare("UPDATE orders SET state=? WHERE id=?").run(state, row.id);
				return { dryRun: false, cancelRequested: id, state };
			}
			const plan = await planReclaimOrder(order);
			const id = reserve(db, plan, session, account);
			// A timeout may mask an accepted order. Leave that reservation pending.
			const result = await client.place(plan);
			if (typeof result !== "string" && !Number.isSafeInteger(result))
				throw Error();
			const orderId = String(result);
			if (!cancelInput.shape.cancelOrderId.safeParse(orderId).success)
				throw Error();
			db.prepare("UPDATE orders SET orderId=?,state='open' WHERE id=?").run(
				orderId,
				id,
			);
			return { ...plan, dryRun: false, orderId };
		} catch (e) {
			if (e instanceof InputError) throw e;
			throw new InputError(
				"Order operation failed or outcome unknown. Check venue and journal before retrying.",
			);
		} finally {
			db?.close();
		}
	};
}
