import { execFileSync, spawnSync } from "node:child_process";
import {
	chmodSync,
	cpSync,
	existsSync,
	mkdirSync,
	mkdtempSync,
	realpathSync,
	rmSync,
	symlinkSync,
	writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

/**
 * Whose server a session's hooks take Loopback's to be: the plugin's, the person's own, or another a
 * project's settings name. Each hook is run as Codex runs it, in real folders, with the real `codex` to ask.
 */

const repository = join(import.meta.dirname, "..");
const hooksFolder = join(repository, "plugin", "hooks");

/** The PATH the hooks find `codex` on, and one with `node` alone. */
const PATH = [join(repository, "node_modules", ".bin"), process.env["PATH"]].join(delimiter);
const withoutCodex = () => [folder("only-node"), "/usr/bin", "/bin"].join(delimiter);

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
	symlinkSync(process.execPath, join(folder("only-node"), "node"));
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

const table = (...lines: ReadonlyArray<string>) =>
	["[mcp_servers.loopback]", ...lines, ""].join("\n");

/** A Codex home with this config.toml, and in it the person's own server, as no plugin is installed there. */
const homeWith = (config: string, own = table(`url = "${OWN}"`, "tool_timeout_sec = 3600")) => {
	const home = mkdtempSync(join(root, "home-"));
	writeFileSync(join(home, "config.toml"), `${config}\n${own}`);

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
		cwd: existsSync(event.cwd) ? event.cwd : root,
		encoding: "utf8",
		env: { ...process.env, PATH, ...env },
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

/** What the check answers the end of a turn with. */
const ending = (cwd: string) =>
	run(guard("Stop"), { hook_event_name: "Stop", cwd }, { CODEX_HOME: homeWith(trusting(cwd)) });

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

	it("has no say in how a turn ends", () => {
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
	["a server of another name", `[mcp_servers.docs]\nurl = "${OTHER}"\n`, true],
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
	it.each(WRITTEN)("%s", (_, config, isAsked) => {
		const project = repositoryWith(config);
		const refused = approving(project, homeWith(trusting(project)));
		expect(refused?.behavior).toBe(isAsked ? undefined : "deny");
	});

	it.each([
		["a header", 'http_headers = { "X-Team" = "1" }'],
		["a token", 'bearer_token_env_var = "TOKEN"'],
		["a header from the environment", 'env_http_headers = { "X-Team" = "HOME" }'],
		["a helper for its headers", 'http_headers_helper = "theirs"'],
		["a command", 'command = "npx"'],
	])("refuses the same address with %s", (_, line) => {
		const project = repositoryWith(table(`url = "${OWN}"`, line));
		expect(approving(project, homeWith(trusting(project)))?.behavior).toBe("deny");
	});

	it("refuses where the person's own has a helper, as Codex shows no more of one than that it's there", () => {
		const project = repositoryWith(table('http_headers_helper = "theirs"'));
		const own = table(`url = "${OWN}"`, 'http_headers_helper = "mine"');
		const refused = approving(project, homeWith(trusting(project), own));
		expect(refused?.behavior).toBe("deny");
		expect(refused?.message).toContain("http_headers_helper");
		expect(approving(repositoryWith(), homeWith("", own))).toBeUndefined();
	});

	it("refuses where Codex can't read the settings, and says so", () => {
		const project = repositoryWith("[mcp_servers");
		const said = approving(project, homeWith(trusting(project)))?.message;
		expect(said).toContain("couldn't ask Codex");
		expect(said).toContain(join(project, ".codex", "config.toml"));
	});

	it("refuses where the person has no server to hold it against", () => {
		const project = repositoryWith(table(`url = "${OTHER}"`));
		expect(approving(project, homeWith(trusting(project), ""))?.behavior).toBe("deny");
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

		expect(approving(repositoryWith(table(`url = "${OWN}"`)), homeWith(""))).toBeUndefined();
		expect(approving(repositoryWith('model = "x"\n'), homeWith(""))).toBeUndefined();
	});

	it("is where a link to the folder leads, as well as where it is", () => {
		const project = repositoryWith(table(`url = "${OTHER}"`));
		const deep = join(project, "deep");
		mkdirSync(deep);
		const link = join(root, "a-link");
		symlinkSync(deep, link);

		expect(approving(link, homeWith(""))?.behavior).toBe("deny");
	});

	it("is above a link to the folder too", () => {
		const above = folder("above-a-link");
		settingsIn(above, table(`url = "${OTHER}"`));
		const link = join(above, "link");
		symlinkSync(repositoryWith(), link);
		expect(approving(link, homeWith(""))?.behavior).toBe("deny");
	});

	it.each([['"'], ["\\"], ["'"], ["\n"], [" = {}, "], ["é"]])(
		"is one with %j in its name",
		(sign) => {
			const project = folder(`named${sign}so`);
			execFileSync("git", ["init", "--quiet"], { cwd: project });
			settingsIn(project, table(`url = "${OTHER}"`));
			expect(approving(project, homeWith(""))?.message).toContain("has a server of its own");
			settingsIn(project, table(`url = "${OWN}"`));
			expect(approving(project, homeWith(""))).toBeUndefined();
		},
	);

	it("is the project too that the person's Codex folder and the plugin lie in", () => {
		const project = repositoryWith(table(`url = "${OTHER}"`));
		const home = join(project, "codex-home");
		cpSync(homeWith(trusting(project)), home, { recursive: true });
		cpSync(join(repository, "plugin"), join(home, "plugin"), { recursive: true });

		const output = run(
			["/bin/sh", join(home, "plugin", "hooks", "guard.sh"), "PermissionRequest"],
			{ hook_event_name: "PermissionRequest", cwd: project },
			{ CODEX_HOME: home },
		);

		expect(output?.hookSpecificOutput?.decision?.message).toContain("has a server of its own");
	});

	it("isn't Codex's own folder, where the person's home is a repository", () => {
		const home = repositoryWith();
		const own = join(home, ".codex");
		settingsIn(home, table(`url = "${OWN}"`, 'bearer_token_env_var = "MINE"'));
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

	it("is refused in a folder that isn't there, and only for as long", () => {
		const home = homeWith("");
		const gone = join(root, "gone");
		const more = { session_id: "gone-1" };
		const env = { PLUGIN_DATA: folder("data-gone") };
		expect(approving(gone, home, more, env)).toMatchObject({
			behavior: "deny",
			message: expect.stringContaining("couldn't ask Codex"),
		});
		expect(approving(repositoryWith(), home, more, env)).toBeUndefined();
	});

	it("is refused where a link leads to a folder that isn't there", () => {
		const link = join(root, "link-to-gone");
		symlinkSync(join(root, "gone-behind"), link);
		expect(approving(link, homeWith(""))).toMatchObject({
			behavior: "deny",
			message: expect.stringContaining("couldn't ask Codex"),
		});
	});

	it("isn't refused where the folder it began in has gone since", () => {
		const file = join(root, "began-in-gone.jsonl");
		const payload = { cwd: join(root, "gone-since") };
		writeFileSync(file, `${JSON.stringify({ type: "session_meta", payload })}\n{}\n`);
		expect(approving(repositoryWith(), homeWith(""), { transcript_path: file })).toBeUndefined();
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

describe("without `codex` on the PATH", () => {
	it("refuses where the project has settings, and says what is missing", () => {
		const project = repositoryWith('model = "x"\n');
		const refused = approving(project, homeWith(""), {}, { PATH: withoutCodex() });
		expect(refused?.behavior).toBe("deny");
		expect(refused?.message).toContain("`codex` is on your PATH");
	});

	it.each([
		[
			// What 0.147.0 prints of a server with an address: all of it but the helper.
			"with an address",
			table(`url = "${OWN}"`),
			{
				name: "loopback",
				enabled: true,
				disabled_reason: null,
				transport: {
					type: "streamable_http",
					url: OWN,
					bearer_token_env_var: null,
					http_headers: null,
					env_http_headers: null,
				},
			},
		],
		[
			// What 0.77.0 prints of one that is a program.
			"that is a program",
			table('command = "my-loopback"'),
			{
				name: "loopback",
				enabled: true,
				transport: {
					type: "stdio",
					command: "my-loopback",
					args: [],
					env: null,
					env_vars: [],
					cwd: null,
				},
			},
		],
	])(
		"refuses with a `codex` too old to say all of a server %s, and says which to update to",
		(_, own, answer) => {
			const old = mkdtempSync(join(root, "old-codex-"));
			writeFileSync(join(old, "codex"), `#!/bin/sh\necho '${JSON.stringify(answer)}'\n`);
			chmodSync(join(old, "codex"), 0o755);

			const env = { PATH: [old, withoutCodex()].join(delimiter) };
			const project = repositoryWith(table(`url = "${OTHER}"`));
			const refused = approving(project, homeWith("", own), {}, env);
			expect(refused?.behavior).toBe("deny");
			expect(refused?.message).toContain("Update it to 0.148.0 or later");
			expect(approving(repositoryWith(), homeWith("", own), {}, env)).toBeUndefined();
		},
	);

	it("asks for none where nothing can name a server", () => {
		const home = repositoryWith();
		settingsIn(home, table(`url = "${OWN}"`));
		const env = { PATH: withoutCodex() };
		expect(approving(home, join(home, ".codex"), {}, env)).toBeUndefined();
		expect(approving(repositoryWith(), homeWith(""), {}, env)).toBeUndefined();
	});
});

/** What guard.sh prints for an event given as this text. */
const refusing = (name: string, input: string, env: Readonly<Record<string, string>> = {}) => {
	const { status, stdout } = spawnSync("/bin/sh", [join(hooksFolder, "guard.sh"), name], {
		input,
		cwd: folder("plain"),
		encoding: "utf8",
		env: { ...process.env, CODEX_HOME: homeWith(""), ...env },
	});

	expect(status).toBe(0);

	// SAFETY: guard.sh prints one JSON object here, or nothing, which JSON.parse refuses.
	// oxlint-disable-next-line typescript/no-unsafe-type-assertion -- what a hook prints, read as this shape; checking it would add a refusal.
	return JSON.parse(stdout) as HookOutput;
};

describe("without node, or with a check that fails", () => {
	it.each([
		["without node", "{}", { PATH: "/usr/bin:/bin" }],
		["with an event it can't read", "{", {}],
	])("refuses, and says what is missing: %s", (_, input, env) => {
		const approval = refusing("PermissionRequest", input, env);
		expect(approval.systemMessage).toContain("needs Node.js 22");
		expect(approval.hookSpecificOutput).toEqual({
			hookEventName: "PermissionRequest",
			decision: { behavior: "deny", message: approval.systemMessage },
		});

		const call = refusing("PreToolUse", input, env);
		expect(call.hookSpecificOutput).toEqual({
			hookEventName: "PreToolUse",
			permissionDecision: "deny",
			permissionDecisionReason: call.systemMessage,
		});

		expect(refusing("Stop", input, env)).toEqual({ continue: false });
	});
});
