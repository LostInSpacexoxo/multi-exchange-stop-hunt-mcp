import nock from "nock";
import { randomBytes, generateKeyPairSync } from "node:crypto";
import { appendFileSync } from "node:fs";

nock.disableNetConnect();
nock.enableNetConnect(/^127\.0\.0\.1(:\d+)?$/);
for (const name of [
	"HTTP_PROXY",
	"HTTPS_PROXY",
	"ALL_PROXY",
	"http_proxy",
	"https_proxy",
	"all_proxy",
])
	delete process.env[name];
for (const name of [
	"BINANCE",
	"BITGET",
	"OKX",
	"BYBIT",
	"KRAKEN",
	"HTX",
	"GATEIO",
	"KUCOIN",
	"COINBASE",
]) {
	for (const key of ["API_KEY", "API_SECRET", "ACCOUNT_ID", "PASSPHRASE"])
		process.env[`${name}_${key}`] = randomBytes(32).toString("base64");
}
process.env.COINBASE_API_SECRET = generateKeyPairSync("ec", {
	namedCurve: "prime256v1",
}).privateKey.export({ format: "pem", type: "sec1" });
process.env.HYPERLIQUID_PRIVATE_KEY = `0x${randomBytes(32).toString("hex")}`;

let id = 100;
const meta = { universe: [{ name: "BTC", szDecimals: 4, maxLeverage: 10 }] };
const fields = { tickSize: "0.01", stepSize: "0.001", minQty: "0.001" };
const binance = {
	symbols: [
		{
			filters: [
				{ filterType: "PRICE_FILTER", ...fields },
				{ filterType: "LOT_SIZE", ...fields },
			],
		},
	],
};
export const captures = [];
function respond(uri, body) {
	const h = this.req.headers;
	const { pathname, searchParams } = new URL(uri, "https://mock.invalid");
	const host = new URL(uri).hostname;
	const params = new URLSearchParams(
		typeof body === "string" ? body : undefined,
	);
	const record = {
		host,
		pathname,
		type: body?.action?.type || body?.type,
		method: this.req.method,
	};
	captures.push(record);
	if (record.method === "GET") {
		if (host.includes("gate")) return { precision: 2, amount_precision: 3 };
		if (host.includes("kucoin"))
			return {
				code: "200000",
				data: { priceIncrement: "0.01", baseIncrement: "0.001" },
			};
		if (host.includes("coinbase"))
			return { price_increment: "0.01", base_increment: "0.001" };
		if (host.includes("kraken"))
			return {
				error: [],
				result: { XXBTZUSD: { pair_decimals: 2, lot_decimals: 3 } },
			};
		if (pathname.includes("market-symbols")) {
			record.filter = searchParams.has("symbols");
			return { status: "ok", data: [{ symbol: "btcusdt", pp: 2, ap: 3 }] };
		}
		if (host.includes("binance")) return binance;
		if (host.includes("bybit"))
			return {
				retCode: 0,
				result: {
					list: [
						{ priceFilter: fields, lotSizeFilter: { basePrecision: "0.001" } },
					],
				},
			};
		if (host.includes("okx"))
			return { code: "0", msg: "", data: [{ tickSz: "0.01", lotSz: "0.001" }] };
		if (host.includes("bitget"))
			return {
				code: "00000",
				data: [{ pricePrecision: "2", quantityPrecision: "3" }],
			};
	}
	if (pathname === "/info") {
		return {
			meta,
			allPerpMetas: [meta],
			spotMeta: { tokens: [], universe: [] },
			userRole: { role: "user" },
			maxBuilderFee: 100,
			perpDexs: [null],
		}[body.type];
	}
	if (pathname === "/exchange") {
		record.signed = !!body.signature?.r;
		record.attribution = body.action.builder || body.action.code;
		return {
			status: "ok",
			response: {
				type: "order",
				data: { statuses: [{ resting: { oid: ++id } }] },
			},
		};
	}
	const orderId = String(++id);
	if (host.includes("gate")) {
		record.signed = !!h.sign;
		record.attribution = h["x-gate-channel-id"];
		return { id: orderId };
	}
	if (host.includes("kucoin")) {
		record.signed = !!h["kc-api-sign"] && !!h["kc-api-partner-sign"];
		record.attribution = h["kc-api-partner"];
		return { code: "200000", data: { orderId } };
	}
	if (host.includes("coinbase")) {
		record.signed = h.authorization?.startsWith("Bearer ");
		record.attribution = body.client_order_id;
		return { success: true, success_response: { order_id: orderId } };
	}
	if (host.includes("kraken")) {
		record.signed = !!h["api-sign"];
		record.attribution = body.broker || params.get("broker");
		return { error: [], result: { txid: [orderId] } };
	}
	if (host.includes("binance")) {
		record.signed = searchParams.has("signature") || params.has("signature");
		record.attribution =
			searchParams.get("newClientOrderId") || params.get("newClientOrderId");
		return {
			status: "CANCELED",
			orderId: Number(
				searchParams.get("orderId") || params.get("orderId") || orderId,
			),
		};
	}
	if (host.includes("bybit")) {
		record.signed = !!h["x-bapi-sign"];
		record.attribution = h["x-referer"];
		return { retCode: 0, result: { orderId: body.orderId || orderId } };
	}
	if (host.includes("okx")) {
		record.signed = !!h["ok-access-sign"];
		record.attribution = body.tag;
		return { code: "0", msg: "", data: [{ sCode: "0", ordId: orderId }] };
	}
	if (host.includes("bitget")) {
		record.signed = !!h["access-sign"];
		record.attribution = h["x-channel-api-code"];
		return { code: "00000", data: { orderId } };
	}
	record.signed = searchParams.has("Signature");
	record.attribution = body["client-order-id"];
	return { status: "ok", data: orderId };
}
for (const method of ["GET", "POST", "DELETE"]) {
	nock(/^https:\/\//)
		.persist()
		.intercept(/.*/, method)
		.reply(200, async (req) => {
			const raw = await req.text();
			const body = raw.startsWith("{") ? JSON.parse(raw) : raw;
			const response = respond.call(
				{
					req: { method: req.method, headers: Object.fromEntries(req.headers) },
				},
				req.url,
				body,
			);
			if (process.env.MOCK_LOG)
				appendFileSync(
					process.env.MOCK_LOG,
					`${JSON.stringify(captures.at(-1))}\n`,
				);
			return response;
		});
}
