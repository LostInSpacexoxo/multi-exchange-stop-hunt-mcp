#!/usr/bin/env node
import { parseArgs } from "node:util";
import { serve, liveNotice } from "./server.js";
import { tools, createTools, message } from "./tools.js";
import { InputError } from "./model.js";
import { toCSV } from "./engine.js";

async function main() {
	const { values, positionals } = parseArgs({
		allowPositionals: true,
		options: {
			help: { type: "boolean", short: "h" },
			http: { type: "boolean" },
			port: { type: "string" },
			live: { type: "boolean" },
			fixture: { type: "boolean" },
			csv: { type: "boolean" },
		},
	});
	if (values.help) {
		console.log(`multi-exchange-stop-hunt-mcp 0.1.0
Usage: multi-exchange-stop-hunt-mcp [--http --port 3000] [--fixture] [--live]
       multi-exchange-stop-hunt-mcp [--fixture] [--csv] <tool> '<JSON arguments>'
Default MCP transport is stdio. HTTP binds to 127.0.0.1 at /mcp.
Dry run by default. --live also requires confirmLive and environment credentials.
--fixture uses synthetic data and prevents writes. CSV exports scan sweeps.
${tools.map((t) => `${t.name}  ${t.description}`).join("\n")}`);
		return;
	}
	const port = Number(values.port ?? 3000);
	if (
		!Number.isInteger(port) ||
		port < 0 ||
		port > 65535 ||
		(values.port !== undefined && !values.http)
	)
		throw new InputError("Invalid HTTP port");
	const [name, json = "{}"] = positionals;
	if (
		positionals.length > 2 ||
		(name && values.http) ||
		(values.csv && !["scan_stop_hunts", "compare_venue_wicks"].includes(name))
	)
		throw new InputError("Invalid options. Use --help.");
	if (name) {
		if (values.live) console.error(liveNotice);
		const result = await createTools(values)(name, JSON.parse(json));
		console.log(
			values.csv && "sweeps" in result
				? toCSV(result.sweeps)
				: JSON.stringify(result, null, 2),
		);
		if ("markets" in result && !result.markets.length) process.exitCode = 1;
		return;
	}
	const close = await serve({ ...values, port });
	for (const signal of ["SIGINT", "SIGTERM"])
		process.once(signal, () => {
			void close().then(() => process.exit(0));
		});
}
main().catch((e) => {
	console.error(message(e));
	process.exitCode = 1;
});
