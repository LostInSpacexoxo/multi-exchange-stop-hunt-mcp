import { execFileSync } from "node:child_process";
import { mkdtempSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { resolve, join } from "node:path";
import assert from "node:assert/strict";
const dir = mkdtempSync(join(tmpdir(), "verify-stop-"));
const run = (cmd, args, cwd = dir) =>
	execFileSync(cmd, args, { cwd, encoding: "utf8", timeout: 120000 });
try {
	const [pack] = JSON.parse(
		run(
			"npm",
			["pack", "--json", "--ignore-scripts", "--pack-destination", dir],
			process.cwd(),
		),
	);
	const tar = join(dir, pack.filename);
	const names = run("tar", ["-tzf", tar]).trim().split("\n");
	for (const file of [
		"package.json",
		"README.md",
		"LICENSE",
		"server.json",
		"dist/index.d.ts",
		"dist/cli.js",
		"dist/index.js",
	])
		assert.ok(names.includes(`package/${file}`), file);
	for (const name of names) {
		assert.match(
			name,
			/^package\/(?:package\.json|README\.md|LICENSE|server\.json|dist\/(?:cli|model|engine|index|markets|orders|plan|trade|server|tools)\.(?:js|d\.ts))$/,
		);
		const content = run("tar", ["-xOzf", tar, name]);
		const suspicious =
			/\/workspace|\/home\/box|-----BEGIN [^\n]*PRIVATE KEY|\b(?:gh[pousr]_|github_pat_|npm_|sk-)[a-zA-Z0-9_-]{18,}|\bAKIA[A-Z0-9]{16}|\b(?:api[_-]?(?:secret|key)|private[_-]?key|password|passphrase|_authToken)["']?\s*[:=]\s*["'][^"'\n]{8,}["']|\b(?:node:test|nock\/|MOCK_LOG)\b/i;
		if (suspicious.test(content)) throw Error(`Suspect contents in ${name}`);
	}
	const manifest = JSON.parse(
		run("tar", ["-xOzf", tar, "package/server.json"]),
	);
	const pkg = JSON.parse(run("tar", ["-xOzf", tar, "package/package.json"]));
	assert.equal(pkg.mcpName, manifest.name);
	assert.equal(pkg.version, manifest.version);
	assert.equal(pkg.name, manifest.packages[0].identifier);
	assert.ok(!pkg.scripts.postinstall);
	console.log("Checked", names.length, "packed files");
	writeFileSync(join(dir, "package.json"), '{"private":true,"type":"module"}');
	run("npm", ["install", "--ignore-scripts", "--no-audit", "--no-fund", tar]);
	assert.match(
		run(join(dir, "node_modules", ".bin", pkg.name), ["--help"]),
		/scan_stop_hunts/,
	);
	const demo = `import { analyze, fixture, venues } from '${pkg.name}'
const result = await analyze({symbols:['BTC']},fixture)
if(venues.length!==10 || result.sweeps.length!==9)throw Error('Import failed')`;
	run(process.execPath, ["--input-type=module", "-e", demo]);
	writeFileSync(
		join(dir, "consumer.ts"),
		`${demo}\nconst severity:number=result.sweeps[0].severity
// @ts-expect-error unsupported venue
await analyze({exchanges:['unknown']},fixture)\n`,
	);
	run(resolve("node_modules/.bin/tsc"), [
		"--noEmit",
		"--strict",
		"--target",
		"ES2023",
		"--module",
		"NodeNext",
		"consumer.ts",
	]);
	console.log("Clean install, CLI, ESM and TypeScript checks passed");
} finally {
	rmSync(dir, { recursive: true, force: true });
}
