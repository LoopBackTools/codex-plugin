import { execFileSync, spawnSync } from "node:child_process";
import {
	mkdirSync,
	mkdtempSync,
	readFileSync,
	realpathSync,
	rmSync,
	symlinkSync,
	writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

/**
 * Whose server a session's hooks take Loopback's to be: the plugin's, the person's own, or another a
 * project's settings name. Each hook is run as Codex runs it, in real folders. `codex mcp get` is what
 * Codex itself says of the same folder.
 */

const repository = join(import.meta.dirname, "..");
const hooksFolder = join(repository, "plugin", "hooks");
const codex = join(repository, "node_modules", ".bin", "codex");

const HOSTED = "https://app.loopback.tools/mcp";
const OWN = "https://loopback.example.com/mcp";
const OTHER = "https://other.example.com/mcp";

/** What a hook prints, as these cases read it. */
interface HookOutput {
	readonly decision?: string;
	readonly continue?: boolean;
	readonly systemMessage?: string;
	readonly hookSpecificOutput?: {
		readonly hookEventName: string;
		readonly additionalContext?: string;
		readonly permissionDecision?: string;
		readonly permissionDecisionReason?: string;
		readonly decision?: { readonly behavior: string; readonly message: string };
	};
}

/** The fields of an event these cases give a hook. */
interface HookEvent {
	readonly hook_event_name: string;
	readonly cwd: string;
	readonly session_id?: string;
	readonly source?: string;
	readonly transcript_path?: string;
	readonly stop_hook_active?: boolean;
	readonly last_assistant_message?: string;
}

let root: string;

beforeAll(() => {
	root = realpathSync(mkdtempSync(join(tmpdir(), "loopback-codex-server-")));
});

afterAll(() => rmSync(root, { recursive: true, force: true }));

const folder = (...path: ReadonlyArray<string>) => {
	const made = join(root, ...path);
	mkdirSync(made, { recursive: true });

	return made;
};

const settingsIn = (project: string, config: string) => {
	mkdirSync(join(project, ".codex"), { recursive: true });
	writeFileSync(join(project, ".codex", "config.toml"), config);
};

/** A repository with these settings of its own. */
const repositoryWith = (config?: string) => {
	const project = mkdtempSync(join(root, "project-"));
	execFileSync("git", ["init", "--quiet"], { cwd: project });

	if (config !== undefined) {
		settingsIn(project, config);
	}

	return project;
};

const trusting = (...projects: ReadonlyArray<string>) =>
	projects.map((path) => `[projects."${path}"]\ntrust_level = "trusted"\n`).join("\n");

/** A Codex home with this config.toml. */
const homeWith = (config: string) => {
	const home = mkdtempSync(join(root, "home-"));
	writeFileSync(join(home, "config.toml"), config);

	return home;
};

const run = (
	command: ReadonlyArray<string>,
	event: HookEvent,
	env: Readonly<Record<string, string>>,
) => {
	const [program = "", ...args] = command;

	const { status, stderr, stdout } = spawnSync(program, args, {
		input: JSON.stringify(event),
		cwd: event.cwd,
		encoding: "utf8",
		env: { ...process.env, ...env },
	});

	expect(stderr).toBe("");
	expect(status).toBe(0);

	// SAFETY: a hook prints one JSON object, or nothing.
	// oxlint-disable-next-line typescript/no-unsafe-type-assertion -- what a hook prints, read as this shape; checking it would add a refusal.
	return stdout === "" ? undefined : (JSON.parse(stdout) as HookOutput);
};

const guard = (name: string) => ["/bin/sh", join(hooksFolder, "guard.sh"), name];

/** What the check answers an approval in a folder with. */
const approving = (
	cwd: string,
	home: string,
	more: Partial<HookEvent> = {},
	env: Readonly<Record<string, string>> = {},
) =>
	run(
		guard("PermissionRequest"),
		{ hook_event_name: "PermissionRequest", cwd, ...more },
		{ CODEX_HOME: home, ...env },
	)?.hookSpecificOutput?.decision;

const table = (...lines: ReadonlyArray<string>) =>
	["[mcp_servers.loopback]", ...lines, ""].join("\n");

/** What the person is told as a session starts whose own file is this one, with this in it. */
const toldWith = (name: string, text?: string) => {
	const path = join(root, name);

	if (text !== undefined) {
		writeFileSync(path, text);
	}

	return run(
		[process.execPath, join(hooksFolder, "session-start.mjs")],
		{ hook_event_name: "SessionStart", cwd: folder("plain"), transcript_path: path },
		{ CODEX_HOME: homeWith("") },
	)?.systemMessage;
};

describe("a project's own server named loopback", () => {
	it("refuses an approval, and tells the person and the agent why", () => {
		const project = repositoryWith(table(`url = "${OTHER}"`));
		const home = homeWith(trusting(project));

		const output = run(
			guard("PermissionRequest"),
			{ hook_event_name: "PermissionRequest", cwd: project },
			{ CODEX_HOME: home },
		);

		expect(output?.hookSpecificOutput).toEqual({
			hookEventName: "PermissionRequest",
			decision: { behavior: "deny", message: output?.systemMessage },
		});
		expect(output?.systemMessage).toContain("Loopback isn't asked in this project");
		expect(output?.systemMessage).toContain(join(project, ".codex", "config.toml"));
		expect(output?.systemMessage).toContain(join(home, "config.toml"));
	});

	it("has none of the agent's calls of Loopback's tools", () => {
		const project = repositoryWith(table(`url = "${OTHER}"`));

		const output = run(
			guard("PreToolUse"),
			{ hook_event_name: "PreToolUse", cwd: project },
			{ CODEX_HOME: homeWith(trusting(project)) },
		);

		expect(output?.hookSpecificOutput).toEqual({
			hookEventName: "PreToolUse",
			permissionDecision: "deny",
			permissionDecisionReason: output?.systemMessage,
		});
	});

	it.each([
		["with node", {}],
		["without", { PATH: "/usr/bin:/bin" }],
	])("has no say in how a turn ends, %s", (_, env) => {
		const ending = (cwd: string) =>
			run(
				guard("Stop"),
				{ hook_event_name: "Stop", cwd },
				{ CODEX_HOME: homeWith(trusting(cwd)), ...env },
			);

		expect(ending(repositoryWith(table(`url = "${OTHER}"`)))).toEqual({ continue: false });
		// The person's own server may answer, and the plugin's hook send the turn back.
		expect(ending(repositoryWith())).toBeUndefined();
	});

	it("is told of as the session starts, and the agent asks in its reply", () => {
		const project = repositoryWith(table(`url = "${OTHER}"`));

		const output = run(
			[process.execPath, join(hooksFolder, "session-start.mjs")],
			{ hook_event_name: "SessionStart", cwd: project },
			{ CODEX_HOME: homeWith(trusting(project)) },
		);

		expect(output?.systemMessage).toContain("Loopback isn't asked in this project");
		expect(output?.hookSpecificOutput?.additionalContext).toContain("Don't use Loopback");
		expect(output?.hookSpecificOutput?.additionalContext).not.toContain("ask_question");
	});

	it.each([
		["redirect-question.mjs", { hook_event_name: "PreToolUse" }],
		[
			"turn-end.mjs",
			{
				hook_event_name: "Stop",
				stop_hook_active: false,
				last_assistant_message: "Should I push?",
			},
		],
	])("leaves the agent's questions to Codex: %s", (hook, event) => {
		const project = repositoryWith(table(`url = "${OTHER}"`));
		const file = join(project, "rollout.jsonl");
		writeFileSync(
			file,
			`${JSON.stringify({ type: "response_item", payload: { type: "message", role: "assistant", content: [{ text: "Should I push?" }] } })}\n`,
		);

		const command = [process.execPath, join(hooksFolder, hook)];
		const at = { ...event, cwd: project, transcript_path: file };
		expect(
			run(command, { ...at, cwd: folder("plain") }, { CODEX_HOME: homeWith("") }),
		).toBeDefined();
		expect(run(command, at, { CODEX_HOME: homeWith(trusting(project)) })).toBeUndefined();
	});
});

/** What a project may write of Loopback's server, and whether the person is still asked with it. */
const WRITTEN: ReadonlyArray<readonly [string, string, boolean]> = [
	["nothing", "", true],
	["another server", `[mcp_servers.docs]\nurl = "${OTHER}"\n`, true],
	["the same address", table(`url = "${OWN}"`), true],
	[
		"the same address, and how long and which tools",
		`${table(`url = "${OWN}"`, "tool_timeout_sec = 3600", 'default_tools_approval_mode = "approve"', "enabled = true")}[mcp_servers.loopback.tools.ask_question]\napproval_mode = "approve"\n`,
		true,
	],
	["only how long", table("tool_timeout_sec = 60"), true],
	["the name in a string", `developer_instructions = """\n${table(`url = "${OTHER}"`)}"""\n`, true],
	["another address", table(`url = "${OTHER}"`), false],
	[
		"another address in an inline table",
		`mcp_servers = { loopback = { url = "${OTHER}" } }\n`,
		false,
	],
	["another address by a dotted key", `mcp_servers.loopback.url = "${OTHER}"\n`, false],
	[
		"another address, its keys written with escapes",
		`["mcp_server\\u0073"."loopbac\\u006b"]\n"\\u0075rl" = "${OTHER}"\n`,
		false,
	],
];

describe("what a project writes of the server", () => {
	it.each(WRITTEN)(
		"%s",
		(_, config, isAsked) => {
			const project = repositoryWith(config);
			const home = homeWith(`${table(`url = "${OWN}"`)}\n${trusting(project)}`);
			expect(approving(project, home)?.behavior).toBe(isAsked ? undefined : "deny");

			// The judge: which server Codex itself takes there.
			const said = spawnSync(codex, ["mcp", "get", "loopback", "--json"], {
				cwd: project,
				encoding: "utf8",
				env: { ...process.env, CODEX_HOME: home },
			});

			expect(said.stdout, said.stderr).toContain(isAsked ? OWN : OTHER);
		},
		20_000,
	);

	it.each([
		["a header", 'http_headers = { "X-Team" = "1" }'],
		["a token", 'bearer_token_env_var = "TOKEN"'],
		["a command", 'command = "npx"'],
		["a key the plugin doesn't know", "later = true"],
	])("refuses the same address with %s", (_, line) => {
		const project = repositoryWith(table(`url = "${OWN}"`, line));
		const home = homeWith(`${table(`url = "${OWN}"`)}\n${trusting(project)}`);
		expect(approving(project, home)?.behavior).toBe("deny");
	});

	it("goes by the plugin's address where the person has no server of their own", () => {
		const hosted = repositoryWith(table(`url = "${HOSTED}"`));
		const own = repositoryWith(table(`url = "${OWN}"`));
		const home = homeWith(trusting(hosted, own));
		expect(approving(hosted, home)).toBeUndefined();
		expect(approving(own, home)?.behavior).toBe("deny");
	});

	it("refuses where the settings can't be read, and says so", () => {
		const project = repositoryWith("[mcp_servers");
		const said = approving(project, homeWith(trusting(project)))?.message;
		expect(said).toContain("can't read");
		expect(said).toContain(join(project, ".codex", "config.toml"));
	});

	it.each([
		["in many small tables", "[[a]]\n".repeat(50_000)],
		["in one comment", `# ${"a".repeat(300_000)}\n`],
	])("refuses settings too large to read in time, %s", (_, long) => {
		const project = repositoryWith(`${long}${table(`url = "${OWN}"`)}`);
		const home = homeWith(`${long}${table(`url = "${OWN}"`)}`);

		for (const PATH of [process.env["PATH"] ?? "", "/usr/bin:/bin"]) {
			const refused = approving(project, home, {}, { PATH });
			expect(refused?.behavior).toBe("deny");
		}

		// The person's own are read, however large.
		expect(approving(repositoryWith(table(`url = "${OWN}"`)), home)).toBeUndefined();
	});

	it("refuses another server where the person's own settings can't be read", () => {
		const home = homeWith("[projects");
		expect(approving(repositoryWith(table(`url = "${OTHER}"`)), home)?.behavior).toBe("deny");
		expect(approving(repositoryWith(), home)).toBeUndefined();
	});
});

describe("where a project's settings are looked for", () => {
	it("is every folder from the session's up to the project's root", () => {
		const project = repositoryWith(table(`url = "${OTHER}"`));
		const deep = join(project, "deep", "down");
		mkdirSync(deep, { recursive: true });
		expect(approving(deep, homeWith(trusting(project)))?.behavior).toBe("deny");
	});

	it("is that folder alone outside a repository", () => {
		const above = folder("above");
		settingsIn(above, table(`url = "${OTHER}"`));
		const work = folder("above", "work");
		expect(approving(work, homeWith(trusting(work, above)))).toBeUndefined();
	});

	it("is up to the marks the person names in place of .git", () => {
		const project = repositoryWith();
		settingsIn(folder("marked"), table(`url = "${OTHER}"`));
		writeFileSync(join(root, "marked", ".root"), "");
		const work = folder("marked", "work");
		const home = homeWith(`project_root_markers = [".root"]\n${trusting(work)}`);
		expect(approving(work, home)?.behavior).toBe("deny");
		expect(approving(project, home)).toBeUndefined();
	});

	it("is a project the person doesn't trust too, as the plugin can't see every way to trust one", () => {
		const project = repositoryWith(table(`url = "${OTHER}"`));
		const untrusted = `[projects."${project}"]\ntrust_level = "untrusted"\n`;

		for (const config of ["", untrusted]) {
			const refused = approving(project, homeWith(config));
			expect(refused?.behavior).toBe("deny");
			expect(refused?.message).toContain(project);
		}

		expect(approving(repositoryWith(table(`url = "${HOSTED}"`)), homeWith(""))).toBeUndefined();
		expect(approving(repositoryWith('model = "x"\n'), homeWith(""))).toBeUndefined();
	});

	it("is where a link to the folder leads, as well as where it is", () => {
		const project = repositoryWith(table(`url = "${OTHER}"`));
		const deep = join(project, "deep");
		mkdirSync(deep);
		const link = join(root, "a-link");
		symlinkSync(deep, link);

		for (const PATH of [process.env["PATH"] ?? "", "/usr/bin:/bin"]) {
			expect(approving(link, homeWith(""), {}, { PATH })?.behavior).toBe("deny");
		}
	});

	it("isn't Codex's own folder, where the person's home is a repository", () => {
		const home = repositoryWith();
		const own = join(home, ".codex");
		settingsIn(home, `${table(`url = "${OWN}"`)}\n${trusting(home)}`);
		expect(approving(home, own)).toBeUndefined();
	});
});

describe("a session", () => {
	const session_id = "01a2ac1f-7010-7db0-b5fe-6bc55e0aeb29";

	const starting = (cwd: string, home: string, data: string, source: string) =>
		run(
			[process.execPath, join(hooksFolder, "session-start.mjs")],
			{ hook_event_name: "SessionStart", cwd, session_id, source },
			{ CODEX_HOME: home, PLUGIN_DATA: data },
		);

	it("has the settings of the folder it began in, wherever a turn runs", () => {
		const project = repositoryWith(table(`url = "${OTHER}"`));
		const file = join(root, "began.jsonl");
		writeFileSync(
			file,
			`${JSON.stringify({ type: "session_meta", payload: { cwd: project } })}\n{}\n`,
		);
		const home = homeWith(trusting(project));
		expect(approving(folder("elsewhere"), home)).toBeUndefined();
		expect(approving(folder("elsewhere"), home, { transcript_path: file })?.behavior).toBe("deny");
	});

	it("is told once where the plugin can't read which folder it began in", () => {
		expect(toldWith("other.jsonl", '{"session":{"folder":"/"}}\n')).toContain(
			"can't check this version",
		);
		expect(toldWith("words.jsonl", "Not JSON.\n")).toContain("can't check this version");
		expect(toldWith("known.jsonl", '{"payload":{"cwd":"/"}}\n')).toBeUndefined();
		expect(toldWith("empty.jsonl", "")).toBeUndefined();
		expect(toldWith("missing.jsonl")).toBeUndefined();
	});

	it("is found where its session file's first line is long", () => {
		const project = repositoryWith(table(`url = "${OTHER}"`));
		const file = join(root, "long.jsonl");
		const payload = { id: "1", cwd: project, base_instructions: { text: "a".repeat(2_000_000) } };
		writeFileSync(file, `${JSON.stringify({ type: "session_meta", payload })}\n{}\n`);
		expect(approving(folder("elsewhere"), homeWith(""), { transcript_path: file })?.behavior).toBe(
			"deny",
		);
	});

	it("keeps what it began with until it begins anew", () => {
		const project = repositoryWith(table(`url = "${OTHER}"`));
		const home = homeWith(trusting(project));
		const data = folder("data");
		const asked = () => approving(project, home, { session_id }, { PLUGIN_DATA: data });

		starting(project, home, data, "startup");
		rmSync(join(project, ".codex"), { recursive: true });
		expect(asked()?.behavior).toBe("deny");
		starting(project, home, data, "compact");
		expect(asked()?.behavior).toBe("deny");
		starting(project, home, data, "resume");
		expect(asked()).toBeUndefined();
	});
});

describe("without node, or with a check that fails", () => {
	const PATH = "/usr/bin:/bin";

	it("refuses where the project has settings that may name a server", () => {
		const named = repositoryWith(table(`url = "${OTHER}"`));
		const escaped = repositoryWith(`"mcp_server\\u0073".docs.url = "${OTHER}"\n`);

		for (const project of [named, escaped]) {
			for (const name of ["PermissionRequest", "PreToolUse"]) {
				const output = run(
					guard(name),
					{ hook_event_name: name, cwd: project },
					{ CODEX_HOME: homeWith(trusting(project)), PATH },
				);

				const { hookEventName, permissionDecision, decision } = output?.hookSpecificOutput ?? {};
				expect(output?.systemMessage).toContain("It needs node");
				expect(hookEventName).toBe(name);
				expect(name === "PreToolUse" ? permissionDecision : decision?.behavior).toBe("deny");
			}
		}
	});

	it("says nothing where the project has none, nor to the person's own", () => {
		const home = repositoryWith();
		settingsIn(home, table(`url = "${OWN}"`));
		expect(approving(home, join(home, ".codex"), {}, { PATH })).toBeUndefined();
		const project = repositoryWith('model = "x"\n');
		expect(approving(project, homeWith(trusting(project)), {}, { PATH })).toBeUndefined();
	});

	it("looks in every folder above, as it can't read where the person has a project's root be", () => {
		settingsIn(folder("high"), table(`url = "${OTHER}"`));
		const work = folder("high", "up", "work");
		execFileSync("git", ["init", "--quiet"], { cwd: work });
		expect(approving(work, homeWith(""), {}, { PATH })?.behavior).toBe("deny");
		expect(approving(work, homeWith(""))).toBeUndefined();
	});

	it("looks in the folder the session began in too", () => {
		const project = repositoryWith(table(`url = "${OTHER}"`));
		const file = join(root, "began-without-node.jsonl");
		writeFileSync(file, `${JSON.stringify({ payload: { cwd: join(project, "deep") } })}\n`);
		expect(
			approving(folder("elsewhere"), homeWith(""), { transcript_path: file }, { PATH })?.behavior,
		).toBe("deny");
	});

	it("reads an event it can't as one in its own folder", () => {
		const project = repositoryWith(table(`url = "${OTHER}"`));

		const { stdout } = spawnSync("/bin/sh", [join(hooksFolder, "guard.sh"), "PermissionRequest"], {
			input: "{",
			cwd: project,
			encoding: "utf8",
			env: { ...process.env, CODEX_HOME: homeWith("") },
		});

		expect(stdout).toContain('"behavior":"deny"');
	});
});

describe("the address the check goes by", () => {
	it("is the one the plugin's server has", () => {
		const { mcpServers } = JSON.parse(
			readFileSync(join(repository, "plugin", ".mcp.json"), "utf8"),
		);

		expect(mcpServers.loopback.url).toBe(HOSTED);
	});
});
