import { spawn } from "node:child_process";
import { once } from "node:events";
import assert from "node:assert/strict";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";

export async function session(
	mode,
	run,
	{ flags = [], env = {}, mock = false } = {},
) {
	const args = [
		...(mock ? ["--import", "./test/mock.mjs"] : []),
		"dist/cli.js",
		...flags,
	];
	const client = new Client({ name: "verification", version: "1.0.0" });
	let child,
		transport,
		stderr = "",
		url;
	try {
		if (mode === "stdio") {
			transport = new StdioClientTransport({
				command: process.execPath,
				args,
				env,
				stderr: "pipe",
			});
			transport.stderr.on("data", (data) => {
				stderr += data;
			});
		} else {
			child = spawn(process.execPath, [...args, "--http", "--port", "0"], {
				env,
				stdio: ["ignore", "pipe", "pipe"],
			});
			url = await new Promise((resolve, reject) => {
				const timer = setTimeout(
					() => reject(Error("HTTP startup timeout")),
					10000,
				).unref();
				child.once("exit", () => reject(Error("Server exited")));
				child.stderr.on("data", (data) => {
					stderr += data;
					const match = /http:\/\/127\.0\.0\.1:\d+\/mcp/.exec(stderr);
					if (match) {
						clearTimeout(timer);
						resolve(new URL(match[0]));
					}
				});
			});
			transport = new StreamableHTTPClientTransport(url);
		}
		await client.connect(transport);
		assert.equal(
			client.getServerVersion().name,
			"multi-exchange-stop-hunt-mcp",
		);
		if (child) assert.ok(transport.sessionId);
		if (flags.includes("--live")) assert.match(stderr, /SIEBLY.*0\.1%/);
		const { tools } = await client.listTools();
		assert.equal(tools.length, 6);
		const call = async (name, args = {}, fail = false) => {
			const response = await client.callTool(
				{ name, arguments: args },
				undefined,
				{ timeout: 90000 },
			);
			assert.equal(
				!!response.isError,
				fail,
				`${name} ${response.content[0].text.slice(0, 120)}`,
			);
			if (fail) return response.content[0].text;
			assert.deepEqual(
				response.structuredContent,
				JSON.parse(response.content[0].text),
			);
			return response.structuredContent;
		};
		await run(call, tools, url);
		if (child) await transport.terminateSession();
	} finally {
		await client.close();
		if (child && child.exitCode === null) {
			const exit = once(child, "exit", { signal: AbortSignal.timeout(5000) });
			child.kill("SIGTERM");
			assert.deepEqual(await exit, [0, null]);
		} else if (!child) assert.equal(transport.pid, null);
	}
}
