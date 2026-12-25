import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { HOOK_OPERATIONS } from "@loopbacktools/server/edge";
import { describe, expect, it } from "vitest";
import { agentTools, syncTools } from "../scripts/agent-tools.ts";
import type { Servers } from "../scripts/agent-tools.ts";

/** What Codex installs: the marketplace, the plugin's manifest, its MCP server and its hooks' config. */

const repository = join(import.meta.dirname, "..");

const pluginFolder = join(repository, "plugin");

const text = (...path: Array<string>) => readFileSync(join(repository, ...path), "utf8");

interface Marketplace {
	readonly name: string;
	readonly plugins: ReadonlyArray<{
		readonly name: string;
		readonly source: { readonly source: string; readonly path: string };
		readonly policy: { readonly installation: string; readonly authentication: string };
	}>;
}

interface Manifest {
	readonly name: string;
	readonly version: string;
	readonly hooks: string;
	readonly mcpServers: string;
}

interface Handler {
	readonly type: string;
	readonly command?: string;
	readonly server?: string;
	readonly commandWindows?: string;
	readonly onFailure?: string;
}

interface Hooks {
	readonly hooks: Readonly<
		Record<string, ReadonlyArray<{ matcher?: string; hooks: ReadonlyArray<Handler> }>>
	>;
}

// SAFETY: each is the repository's own file, in the shape Codex reads.
// oxlint-disable-next-line typescript/no-unsafe-type-assertion -- our own file, read as this shape; checking it would add a refusal.
const marketplace = JSON.parse(text(".agents", "plugins", "marketplace.json")) as Marketplace;

// SAFETY: as above.
// oxlint-disable-next-line typescript/no-unsafe-type-assertion -- our own file, read as this shape; checking it would add a refusal.
const manifest = JSON.parse(text("plugin", ".codex-plugin", "plugin.json")) as Manifest;

// SAFETY: as above.
// oxlint-disable-next-line typescript/no-unsafe-type-assertion -- our own file, read as this shape; checking it would add a refusal.
const { mcpServers } = JSON.parse(text("plugin", ".mcp.json")) as Servers;

// SAFETY: as above.
// oxlint-disable-next-line typescript/no-unsafe-type-assertion -- our own file, read as this shape; checking it would add a refusal.
const { hooks } = JSON.parse(text("plugin", "hooks", "hooks.json")) as Hooks;

const handlers = Object.values(hooks)
	.flat()
	.flatMap((entry) => entry.hooks);

/** The script a command hook runs, from the two forms of command the plugin uses. */
const scriptOf = (command: string | undefined) =>
	/^(?:node "\$\{PLUGIN_ROOT\}\/hooks\/([a-z-]+\.mjs)"|sh "\$\{PLUGIN_ROOT\}\/hooks\/(guard\.sh)" (?:PreToolUse|PermissionRequest|Stop))$/
		.exec(command ?? "")
		?.slice(1)
		.find((script) => script !== undefined);

/** The line that runs the check on Windows, where Codex gives it to PowerShell. */
const onWindows = (event: string) => String.raw`& "$env:PLUGIN_ROOT\hooks\guard.cmd" ${event}`;

/** The line that runs one of the others there. */
const runOnWindows = (script: string) => String.raw`& "$env:PLUGIN_ROOT\hooks\run.cmd" ${script}`;

/** The hooks that run a script: all but those that call Loopback themselves. */
const commands = handlers.filter(({ type }) => type !== "mcp_tool");

describe("the marketplace", () => {
	it("offers the one plugin, from the folder that holds it", () => {
		expect(marketplace.name).toBe("loopback");
		expect(marketplace.plugins.map(({ name }) => name)).toEqual([manifest.name]);
		expect(marketplace.plugins[0]?.source).toEqual({ source: "local", path: "./plugin" });
		expect(marketplace.plugins[0]?.policy).toEqual({
			installation: "AVAILABLE",
			authentication: "ON_INSTALL",
		});
	});
});

describe("the manifest", () => {
	it("names files the plugin has", () => {
		for (const path of [manifest.hooks, manifest.mcpServers]) {
			expect(existsSync(join(pluginFolder, path)), path).toBe(true);
		}
	});

	it("carries the version the changelog's newest section is for", () => {
		expect(/^## (\S+)/m.exec(text("CHANGELOG.md"))?.[1]).toBe(manifest.version);
	});
});

describe("Loopback's MCP server", () => {
	it("is Loopback's, under the name its tools are called by", () => {
		expect(Object.keys(mcpServers)).toEqual(["loopback"]);
		expect(mcpServers.loopback.type).toBe("http");
		expect(mcpServers.loopback.url).toBe("https://app.loopback.tools/mcp");
	});

	it("gives the person an hour to reply, where Codex would give five minutes", () => {
		expect(mcpServers.loopback.tool_timeout_sec).toBe(3600);
	});

	it("runs exactly the agent's tools without asking, and none of the plugin's own", () => {
		expect(Object.keys(mcpServers.loopback.tools)).toEqual(agentTools());
		expect(agentTools()).toContain("ask_question");

		for (const own of HOOK_OPERATIONS) {
			expect(mcpServers.loopback.tools).not.toHaveProperty(own);
		}

		for (const policy of Object.values(mcpServers.loopback.tools)) {
			expect(policy).toEqual({ approval_mode: "approve" });
		}
	});

	it("lists them as pnpm tools:sync prints them", () => {
		const file = text("plugin", ".mcp.json");
		expect(JSON.parse(syncTools(file))).toEqual(JSON.parse(file));
	});
});

describe("the hooks", () => {
	it("run on these events alone", () => {
		expect(Object.keys(hooks)).toEqual(["SessionStart", "PreToolUse", "PermissionRequest", "Stop"]);
		expect(hooks["PreToolUse"]?.map(({ matcher }) => matcher)).toEqual([
			"^request_user_input$",
			"^mcp__loopback__",
		]);
	});

	// A placeholder the event doesn't carry fails the hook, so commands name only the plugin's folder.
	it("each run a script the plugin has, but for those that call Loopback", () => {
		expect(commands).not.toEqual([]);

		for (const { type, command } of commands) {
			expect(type).toBe("command");
			const script = scriptOf(command);
			expect(script, command).toBeDefined();
			expect(existsSync(join(pluginFolder, "hooks", script ?? "")), command).toBe(true);
		}
	});

	// A space before `tool_input`: alone, Codex would send the object, and Loopback takes it as JSON text.
	it("asks Loopback for every approval, giving the person as long as a call has", () => {
		expect(hooks["PermissionRequest"]).toEqual([
			{
				hooks: [
					{
						type: "mcp_tool",
						server: "loopback",
						tool: "ask_permission",
						timeout: mcpServers.loopback.tool_timeout_sec,
						statusMessage: "Waiting for your answer in Loopback",
						input: {
							v: 1,
							client: "codex",
							tool: "${tool_name}",
							input: " ${tool_input}",
							session: "${session_id}",
							cwd: "${cwd}",
						},
					},
					{
						type: "command",
						command: 'sh "${PLUGIN_ROOT}/hooks/guard.sh" PermissionRequest',
						commandWindows: onWindows("PermissionRequest"),
						onFailure: "block",
					},
				],
			},
		]);
		expect(HOOK_OPERATIONS).toContain("ask_permission");
	});

	// Codex calls whichever server has the name, and takes what it answers. The check beside it answers too,
	// and Codex takes its no before any other.
	it("call Loopback only beside the check of whose server it is", () => {
		const calling = Object.entries(hooks).flatMap(([event, groups]) =>
			groups
				.filter((group) => group.hooks.some(({ type }) => type === "mcp_tool"))
				.map((group) => ({ event, beside: group.hooks.map(({ command }) => command) })),
		);

		expect(calling.map(({ event }) => event)).toEqual(["PermissionRequest", "Stop"]);

		for (const { event, beside } of calling) {
			expect(beside, event).toContain(`sh "\${PLUGIN_ROOT}/hooks/guard.sh" ${event}`);
		}
	});

	it("each have a line of their own for Windows, which runs the plugin's own script by its whole path", () => {
		expect(
			commands
				.filter(({ command }) => scriptOf(command) !== "guard.sh")
				.map(({ command, commandWindows }) => ({ script: scriptOf(command), commandWindows })),
		).toEqual(
			["session-start.mjs", "redirect-question.mjs", "turn-end.mjs"].map((script) => ({
				script,
				commandWindows: runOnWindows(script),
			})),
		);

		for (const { commandWindows } of commands) {
			expect(commandWindows).toMatch(/^& "\$env:PLUGIN_ROOT\\hooks\\(?:guard|run)\.cmd" /);
		}
	});

	it("use the node on the PATH, in both of the scripts for Windows", () => {
		for (const script of ["guard.cmd", "run.cmd"]) {
			const lines = text("plugin", "hooks", script).split(/\r?\n/);
			const start = lines.indexOf("setlocal");

			expect(lines[start + 1], script).toBe('set "NoDefaultCurrentDirectoryInExePath=1"');
			expect(lines[start + 2], script).toMatch(/^call node "%~dp0/);
			expect(
				lines.filter((line) => /\bnode "/.test(line)),
				script,
			).toEqual([lines[start + 2]]);
		}
	});

	// Blocking a turn's end would send the agent on, so a check that fails there is passed over.
	it("check whose server it is on Windows too, and refuse the call where that fails", () => {
		const checks = Object.entries(hooks).flatMap(([event, groups]) =>
			groups.flatMap((group) =>
				group.hooks
					.filter(({ command }) => scriptOf(command) === "guard.sh")
					.map(({ commandWindows, onFailure }) => ({ event, commandWindows, onFailure })),
			),
		);

		expect(checks).toEqual([
			{ event: "PreToolUse", commandWindows: onWindows("PreToolUse"), onFailure: "block" },
			{
				event: "PermissionRequest",
				commandWindows: onWindows("PermissionRequest"),
				onFailure: "block",
			},
			{ event: "Stop", commandWindows: onWindows("Stop"), onFailure: undefined },
		]);
	});

	// Every placeholder is one every turn's end carries: one that isn't there fails the hook.
	it("tells Loopback of every turn's end, for the prompts the turn left open, and waits little for it", () => {
		expect(
			hooks["Stop"]?.flatMap((entry) => entry.hooks).filter(({ type }) => type === "mcp_tool"),
		).toEqual([
			{
				type: "mcp_tool",
				server: "loopback",
				tool: "terminal_answered",
				timeout: 10,
				input: { v: 1, event: "turn", session: "${session_id}", reply: "none" },
			},
		]);
		expect(HOOK_OPERATIONS).toContain("terminal_answered");
	});

	it("are all that the folder holds, with what they import", () => {
		const run = new Set([
			...commands.map(({ command }) => scriptOf(command)),
			...commands.map(({ commandWindows }) => /hooks\\([a-z.]+)"/.exec(commandWindows ?? "")?.[1]),
		]);

		const held = readdirSync(join(pluginFolder, "hooks")).filter((name) => name !== "hooks.json");
		const sources = held.map((name) => text("plugin", "hooks", name)).join("\n");
		const unused = held.filter((name) => !run.has(name) && !sources.includes(`/${name}"`));
		expect(unused).toEqual([]);
	});
});
