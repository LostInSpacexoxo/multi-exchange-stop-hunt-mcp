import { z } from "zod";
import { analyze, compareWicks, fixture, inspect } from "./engine.js";
import { InputError, capabilities, inspectInput, scanInput } from "./model.js";
import { readMarket } from "./markets.js";
import { createExecutor, type Options } from "./orders.js";
import {
	planReclaimOrder,
	planInput,
	executeInput,
	cancelInput,
} from "./plan.js";

const scanDescription =
	"Detect recent closed-bar swing sweeps. Supply base symbols and one or more candle intervals.";
const write = "execute_reclaim_order";
const list = "list_supported_exchanges";
const schemas = {
	scan_stop_hunts: scanInput,
	inspect_liquidity_levels: inspectInput,
	compare_venue_wicks: scanInput,
	plan_reclaim_order: planInput,
	execute_reclaim_order: z.union([executeInput, cancelInput]),
	list_supported_exchanges: z.strictObject({}),
};
export type ToolName = keyof typeof schemas;
const descriptions: Record<ToolName, string> = {
	scan_stop_hunts: scanDescription,
	inspect_liquidity_levels:
		"Measure high and low clusters and visible base-asset depth at or beyond those levels.",
	compare_venue_wicks:
		"Compare latest wicks, recent extremes and same-bar sweep confirmations across venues.",
	plan_reclaim_order:
		"Round a dry-run limit template to venue increments. Stop and target are illustrative only.",
	execute_reclaim_order:
		"Dry run by default. With --live and confirmLive place one limit entry, or provide exchange, symbol and cancelOrderId to cancel an owned order. No attached exits.",
	list_supported_exchanges:
		"List markets, supported timeframes, data and order capabilities.",
};
export const tools = (Object.keys(schemas) as ToolName[]).map((name) => {
	const schema = z.toJSONSchema(schemas[name], {
		io: "input",
		target: "draft-7",
	});
	const properties =
		name === write
			? {
					...z.toJSONSchema(executeInput, { io: "input" }).properties,
					...z.toJSONSchema(cancelInput, { io: "input" }).properties,
				}
			: schema.properties;
	return {
		name,
		description: descriptions[name],
		inputSchema: {
			...schema,
			type: "object" as const,
			properties,
			additionalProperties: false,
		},
		annotations: {
			readOnlyHint: name !== write,
			destructiveHint: name === write,
			idempotentHint: name !== write,
			openWorldHint: name !== list,
		},
	};
});

export function createTools(options: Options = {}) {
	const execute = createExecutor(options);
	const read = options.fixture ? fixture : readMarket;
	return async function call(name: string, args: unknown = {}) {
		switch (name) {
			case list:
				schemas[list].parse(args);
				return { exchanges: capabilities };
			case "scan_stop_hunts":
			case "compare_venue_wicks": {
				const { comparable, ...result } = await analyze(
					scanInput.parse(args),
					read,
				);
				if (name === "compare_venue_wicks")
					return {
						fixture: !!options.fixture,
						...result,
						comparisons: compareWicks(comparable),
					};
				return { fixture: !!options.fixture, ...result };
			}
			case "inspect_liquidity_levels": {
				const p = inspectInput.parse(args);
				return {
					fixture: !!options.fixture,
					...p,
					...inspect(
						await read(p.exchange, p.symbol, p.timeframe),
						p.lookback,
						p.clusterBps,
					),
				};
			}
			case "plan_reclaim_order":
				return planReclaimOrder(planInput.parse(args), options.fixture);
			case write:
				return execute(schemas[write].parse(args));
			default:
				throw new InputError("Unknown tool");
		}
	};
}

export function message(e: unknown) {
	if (e instanceof InputError) return e.message;
	if (e instanceof z.ZodError)
		return "Invalid tool arguments. Check required fields, types and bounds. Extra fields are forbidden.";
	return "Operation failed";
}
