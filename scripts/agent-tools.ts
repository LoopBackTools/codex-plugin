/**
 * What .mcp.json says of Loopback's tools, generated: the agent's tools, which run without asking, from
 * the server the plugin is tested against: its agent operations, less the plugin's own
 * (`HOOK_OPERATIONS`). A tool it doesn't list is asked about as any MCP server's is. Run after moving to
 * another server release:
 *
 *     pnpm tools:sync
 *
 * test/package.test.ts fails while .mcp.json differs from what this prints.
 */
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { AGENT_OPERATIONS, HOOK_OPERATIONS } from "@loopbacktools/server/edge";

/** How Codex asks before a tool runs: `approve` runs it without asking. */
interface ToolPolicy {
	readonly approval_mode: string;
}

/** One MCP server, as Codex reads a plugin's. */
interface Server {
	readonly type: string;
	readonly url: string;
	readonly tool_timeout_sec: number;
	readonly tools: Readonly<Record<string, ToolPolicy>>;
}

/** .mcp.json, as Codex reads a plugin's. */
export interface Servers {
	readonly mcpServers: { readonly loopback: Server };
}

/** The tools an agent calls. */
export const agentTools = (): ReadonlyArray<string> =>
	Object.keys(AGENT_OPERATIONS).filter((tool) => !HOOK_OPERATIONS.some((own) => own === tool));

/** .mcp.json's text with the agent's tools as the server has them; the file's own if they are. */
export const syncTools = (text: string): string => {
	// SAFETY: .mcp.json is the plugin's own, in the shape Codex reads.
	// oxlint-disable-next-line typescript/no-unsafe-type-assertion -- the plugin's .mcp.json, read as this shape; checking it would add a refusal.
	const { mcpServers } = JSON.parse(text) as Servers;

	const tools = Object.fromEntries(
		agentTools().map((tool) => [tool, { approval_mode: "approve" }] as const),
	);

	const loopback: Server = { ...mcpServers.loopback, tools };

	return `${JSON.stringify({ mcpServers: { loopback } }, null, "\t")}\n`;
};

if (import.meta.main) {
	const path = join(import.meta.dirname, "..", "plugin", ".mcp.json");
	writeFileSync(path, syncTools(readFileSync(path, "utf8")));
}
