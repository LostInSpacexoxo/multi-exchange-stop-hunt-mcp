import { RestClient as Gate } from "gateio-api";
import { SpotClient as Kucoin } from "kucoin-api";
import { CBAdvancedTradeClient as Coinbase } from "coinbase-api";
import { RestClient as Hyperliquid } from "@siebly/hyperliquid-api";
import { SpotClient as Kraken } from "@siebly/kraken-api";
import { SpotClient as Htx } from "@siebly/htx-api";
import { MainClient as Binance } from "binance";
import { RestClientV5 as Bybit } from "bybit-api";
import { RestClient as Okx } from "okx-api";
import { RestClientV2 as Bitget } from "bitget-api";
import { InputError, product, type Venue } from "./model.js";
import type { Plan } from "./plan.js";

function numeric(id: string) {
	const n = Number(id);
	if (!Number.isSafeInteger(n) || String(n) !== id) throw Error();
	return n;
}
interface Broker {
	place(p: Plan): Promise<unknown>;
	cancel(id: string): Promise<boolean | "closed">;
}
export function broker(exchange: Venue, base: string): Broker {
	function env(name: string) {
		const value = process.env[`${exchange.toUpperCase()}_${name}`];
		if (!value?.trim())
			throw new InputError("Required credential environment variable missing");
		return value;
	}
	const symbol = product(exchange, base);
	const credentials = () => ({
		apiKey: env("API_KEY"),
		apiSecret: env("API_SECRET"),
	});
	switch (exchange) {
		case "gateio": {
			const c = new Gate(credentials());
			return {
				place: async (p) =>
					(
						await c.submitSpotOrder({
							currency_pair: symbol,
							account: "spot",
							side: p.side,
							type: "limit",
							amount: p.quantity,
							price: p.entry,
						})
					).id,
				cancel: async (id) => {
					const r = await c.cancelSpotOrder({
						currency_pair: symbol,
						order_id: id,
					});
					return (
						r.id === id &&
						(r.status === "cancelled" || r.status === "closed"
							? "closed"
							: true)
					);
				},
			};
		}
		case "kucoin": {
			const c = new Kucoin({
				...credentials(),
				apiPassphrase: env("PASSPHRASE"),
			});
			return {
				place: async (p) =>
					(
						await c.submitHFOrder({
							symbol,
							side: p.side,
							type: "limit",
							price: p.entry,
							size: p.quantity,
						})
					).data.orderId,
				cancel: async (orderId) =>
					(await c.cancelHFOrder({ symbol, orderId })).data.orderId === orderId,
			};
		}
		case "coinbase": {
			const c = new Coinbase({
				apiKey: env("API_KEY"),
				apiSecret: env("API_SECRET").replaceAll("\\n", "\n"),
			});
			return {
				place: async (p) => {
					const r = await c.submitOrder({
						product_id: symbol,
						side: p.side === "buy" ? "BUY" : "SELL",
						order_configuration: {
							limit_limit_gtc: {
								base_size: p.quantity,
								limit_price: p.entry,
								post_only: false,
							},
						},
					});
					if (r.success) return r.success_response?.order_id;
				},
				cancel: async (id) => {
					const [r] = (await c.cancelOrders({ order_ids: [id] })).results;
					return r.success && r.order_id === id;
				},
			};
		}
		case "hyperliquid": {
			const c = new Hyperliquid({ privateKey: env("PRIVATE_KEY") });
			return {
				place: async (p) => {
					const r = await c.submitLimitOrder({
						symbol,
						side: p.side,
						size: p.quantity,
						price: p.entry,
						timeInForce: "Gtc",
					});
					if (r.status !== "ok") throw Error();
					const s = r.response.data.statuses[0];
					if ("resting" in s) return s.resting.oid;
					if ("filled" in s) return s.filled.oid;
				},
				cancel: async (id) => {
					const r = await c.cancelOrders({
						cancels: [{ a: symbol, o: numeric(id) }],
					});
					return (
						r.status === "ok" &&
						r.response.data.statuses[0] === "success" &&
						"closed"
					);
				},
			};
		}
		case "kraken": {
			const c = new Kraken(credentials());
			return {
				place: async (p) =>
					(
						await c.submitOrder({
							pair: symbol,
							type: p.side,
							ordertype: "limit",
							price: p.entry,
							volume: p.quantity,
						})
					).result.txid[0],
				cancel: async (txid) => {
					const { result } = await c.cancelOrder({ txid });
					return result.count === 1 && (result.pending ? true : "closed");
				},
			};
		}
		case "htx": {
			const c = new Htx(credentials()),
				account = env("ACCOUNT_ID");
			return {
				place: async (p) =>
					(
						await c.submitOrder({
							"account-id": account,
							symbol,
							type: p.side === "buy" ? "buy-limit" : "sell-limit",
							price: p.entry,
							amount: p.quantity,
						})
					).data,
				cancel: async (orderId) =>
					(await c.cancelOrderById({ orderId })).data === orderId,
			};
		}
		case "binance": {
			const c = new Binance({
				api_key: env("API_KEY"),
				api_secret: env("API_SECRET"),
			});
			return {
				place: async (p) =>
					(
						await c.submitNewOrder({
							symbol,
							type: "LIMIT",
							timeInForce: "GTC",
							side: p.side === "buy" ? "BUY" : "SELL",
							quantity: p.quantity,
							price: p.entry,
						})
					).orderId,
				cancel: async (id) => {
					const r = await c.cancelOrder({ symbol, orderId: numeric(id) });
					return (
						r.orderId === numeric(id) &&
						(r.status === "CANCELED" ? "closed" : true)
					);
				},
			};
		}
		case "bybit": {
			const c = new Bybit({ key: env("API_KEY"), secret: env("API_SECRET") });
			return {
				place: async (p) => {
					const r = await c.submitOrder({
						category: "spot",
						symbol,
						side: p.side === "buy" ? "Buy" : "Sell",
						orderType: "Limit",
						price: p.entry,
						qty: p.quantity,
					});
					if (r.retCode === 0) return r.result.orderId;
				},
				cancel: async (orderId) => {
					const r = await c.cancelOrder({ category: "spot", symbol, orderId });
					return r.retCode === 0 && r.result.orderId === orderId;
				},
			};
		}
		case "okx": {
			const c = new Okx({ ...credentials(), apiPass: env("PASSPHRASE") });
			return {
				place: async (p) => {
					const [r] = await c.submitOrder({
						instId: symbol,
						tdMode: "cash",
						side: p.side,
						ordType: "limit",
						px: p.entry,
						sz: p.quantity,
					});
					if (r.sCode === "0") return r.ordId;
				},
				cancel: async (ordId) => {
					const [r] = await c.cancelOrder({ instId: symbol, ordId });
					return r.sCode === "0" && r.ordId === ordId;
				},
			};
		}
		case "bitget": {
			const c = new Bitget({ ...credentials(), apiPass: env("PASSPHRASE") });
			return {
				place: async (p) => {
					const r = await c.spotSubmitOrder({
						symbol,
						side: p.side,
						orderType: "limit",
						force: "gtc",
						price: p.entry,
						size: p.quantity,
					});
					if (r.code === "00000") return r.data.orderId;
				},
				cancel: async (orderId) => {
					const r = await c.spotCancelOrder({ symbol, orderId });
					return r.code === "00000" && r.data.orderId === orderId;
				},
			};
		}
	}
}
