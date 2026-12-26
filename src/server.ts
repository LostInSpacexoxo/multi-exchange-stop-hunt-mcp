import { createServer } from "node:http";
import { randomUUID } from "node:crypto";
import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import {
	CallToolRequestSchema,
	ListToolsRequestSchema,
} from "@modelcontextprotocol/sdk/types.js";
import { createTools, message, tools } from "./tools.js";
import type { Options } from "./orders.js";

function server(call: ReturnType<typeof createTools>) {
	const mcp = new Server(
		{ name: "multi-exchange-stop-hunt-mcp", version: "0.1.0" },
		{ capabilities: { tools: {} } },
	);
	mcp.setRequestHandler(ListToolsRequestSchema, async () => ({ tools }));
	mcp.setRequestHandler(CallToolRequestSchema, async ({ params }) => {
		try {
			const result = await call(params.name, params.arguments);
			return {
				content: [{ type: "text", text: JSON.stringify(result) }],
				structuredContent: result,
			};
		} catch (e) {
			return { isError: true, content: [{ type: "text", text: message(e) }] };
		}
	});
	return mcp;
}

export const liveNotice =
	"LIVE orders enabled with confirmation and environment credentials. Hyperliquid SDK attempts SIEBLY referral and can request main-wallet approval for a 0.1% builder fee. Only the entry is submitted.";
export async function serve(
	options: Options & { http?: boolean; port?: number } = {},
) {
	if (options.live) console.error(liveNotice);
	const call = createTools(options);
	if (!options.http) {
		const mcp = server(call);
		await mcp.connect(new StdioServerTransport());
		return () => mcp.close();
	}
	const sessions = new Map<
		string,
		{ transport: StreamableHTTPServerTransport; last: number }
	>();
	const http = createServer(async (req, res) => {
		const address = http.address();
		if (!address || typeof address === "string")
			return res.writeHead(503).end();
		const host = `127.0.0.1:${address.port}`;
		if (
			req.headers.host !== host ||
			(req.headers.origin && req.headers.origin !== `http://${host}`)
		)
			return res.writeHead(403).end();
		if (req.url !== "/mcp") return res.writeHead(404).end();
		const id = req.headers["mcp-session-id"];
		try {
			if (id !== undefined) {
				const session = typeof id === "string" ? sessions.get(id) : undefined;
				if (!session) return res.writeHead(404).end();
				session.last = Date.now();
				await session.transport.handleRequest(req, res);
				return;
			}
			if (req.method !== "POST") return res.writeHead(400).end();
			if (sessions.size >= 64) return res.writeHead(503).end();
			const transport = new StreamableHTTPServerTransport({
				sessionIdGenerator: randomUUID,
				onsessioninitialized: (key) => {
					sessions.set(key, { transport, last: Date.now() });
				},
			});
			transport.onclose = () => {
				if (transport.sessionId) sessions.delete(transport.sessionId);
			};
			const mcp = server(call);
			await mcp.connect(transport);
			await transport.handleRequest(req, res);
			if (!transport.sessionId) await mcp.close();
		} catch {
			if (!res.headersSent) res.writeHead(400);
			res.end();
		}
	});
	const timer = setInterval(() => {
		for (const session of sessions.values())
			if (Date.now() - session.last > 1800000) void session.transport.close();
	}, 60000).unref();
	await new Promise<void>((resolve, reject) => {
		http.once("error", reject);
		http.listen(options.port ?? 3000, "127.0.0.1", resolve);
	});
	const address = http.address();
	if (address && typeof address !== "string")
		console.error(`Listening on http://127.0.0.1:${address.port}/mcp`);
	return async () => {
		clearInterval(timer);
		const closed = new Promise<void>((resolve) => http.close(() => resolve()));
		await Promise.all([...sessions.values()].map((s) => s.transport.close()));
		http.closeAllConnections();
		await closed;
	};
}
