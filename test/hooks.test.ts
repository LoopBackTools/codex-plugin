import { execFileSync, spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { AGENT_OPERATIONS } from "@loopbacktools/server/edge";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

/**
 * The plugin's hooks, run as Codex runs them: a process given the event's JSON on stdin, in real
 * repositories, whose stdout is what Codex reads.
 */

const hooksFolder = join(import.meta.dirname, "..", "plugin", "hooks");

const HOSTED = "https://app.loopback.tools/mcp";

/** The event's JSON a hook reads on stdin: the fields these cases give it. */
interface HookEvent {
	readonly hook_event_name: string;
	readonly cwd?: string;
	readonly tool_name?: string;
	readonly stop_hook_active?: boolean;
	readonly last_assistant_message?: string | null;
	readonly transcript_path?: string | null;
}

/** What a hook prints, as these cases read it. */
interface HookOutput {
	readonly decision?: string;
	readonly reason?: string;
	readonly systemMessage?: string;
	readonly hookSpecificOutput?: {
		readonly hookEventName: string;
		readonly additionalContext?: string;
		readonly permissionDecision?: string;
		readonly permissionDecisionReason?: string;
	};
}

/** What a hook printed, parsed, or `undefined` when it printed nothing. It must end well either way. */
const runRaw = (
	hook: string,
	input: string,
	env: Readonly<Record<string, string>> = {},
): HookOutput | undefined => {
	const result = spawnSync(process.execPath, [join(hooksFolder, hook)], {
		input,
		encoding: "utf8",
		env: { ...process.env, ...env },
	});

	expect(result.stderr).toBe("");
	expect(result.status).toBe(0);

	// SAFETY: a hook prints one JSON object, or nothing.
	// oxlint-disable-next-line typescript/no-unsafe-type-assertion -- what a hook prints, read as this shape; checking it would add a refusal.
	return result.stdout === "" ? undefined : (JSON.parse(result.stdout) as HookOutput);
};

const run = (hook: string, event: HookEvent, env: Readonly<Record<string, string>> = {}) =>
	runRaw(hook, JSON.stringify(event), env);

const git = (cwd: string, ...args: Array<string>) =>
	execFileSync("git", ["-c", "user.name=Test", "-c", "user.email=test@example.com", ...args], {
		cwd,
		stdio: "pipe",
	});

let root: string;

/** A repository's main checkout, a worktree of it elsewhere, and a folder in no repository. */
let checkout: string;
let worktree: string;
let loose: string;

beforeAll(() => {
	root = realpathSync(mkdtempSync(join(tmpdir(), "loopback-codex-hooks-")));
	checkout = join(root, "acme");
	mkdirSync(join(checkout, "src"), { recursive: true });
	git(checkout, "init", "--quiet");
	git(checkout, "commit", "--quiet", "--allow-empty", "--message", "Start");
	worktree = join(root, "agent-a0102882");
	git(checkout, "worktree", "add", "--quiet", worktree);
	loose = join(root, "notes");
	mkdirSync(loose);
});

afterAll(() => rmSync(root, { recursive: true, force: true }));

/** A Codex home of its own, as `CODEX_HOME` names one, holding `config` as its config.toml. */
const home = (config?: string) => {
	const folder = mkdtempSync(join(root, "home-"));

	if (config !== undefined) {
		writeFileSync(join(folder, "config.toml"), config);
	}

	return folder;
};

/** What the session-start hook tells the agent, and the person, in `cwd` with a Codex home. */
const starting = (cwd: string, codexHome = home()) => {
	const output = run(
		"session-start.mjs",
		{ hook_event_name: "SessionStart", cwd },
		{ CODEX_HOME: codexHome },
	);

	expect(output?.hookSpecificOutput?.hookEventName).toBe("SessionStart");

	return {
		context: output?.hookSpecificOutput?.additionalContext ?? "",
		message: output?.systemMessage,
	};
};

const projectFrom = (cwd: string) => /project: "([^"]*)"/.exec(starting(cwd).context)?.[1];

describe("the project an ask names", () => {
	it("is the folder the repository is checked out in, from anywhere inside it", () => {
		expect(projectFrom(checkout)).toBe("acme");
		expect(projectFrom(join(checkout, "src"))).toBe("acme");
	});

	it("is the main checkout's from a worktree, so one project is never two in the inbox", () => {
		expect(projectFrom(worktree)).toBe("acme");
	});

	it("is the working directory's outside a repository", () => {
		expect(projectFrom(loose)).toBe("notes");
	});

	it("is none where the working directory is gone, as Loopback isn't asked there", () => {
		const { context, message } = starting(join(root, "deleted"));
		expect(context).toContain("Don't use Loopback in this session");
		expect(context).not.toContain('project: "');
		expect(message).toContain("couldn't ask Codex");
	});

	it("is the checkout's own where its .git is kept apart", () => {
		const apart = join(root, "apart");
		mkdirSync(apart);
		git(apart, "init", "--quiet", `--separate-git-dir=${join(root, "elsewhere")}`);
		expect(projectFrom(apart)).toBe("apart");
	});

	it("is the repository's whatever GIT_DIR the session was started with", () => {
		const output = run(
			"session-start.mjs",
			{ hook_event_name: "SessionStart", cwd: loose },
			{ CODEX_HOME: home(), GIT_DIR: join(checkout, ".git") },
		);

		expect(output?.hookSpecificOutput?.additionalContext).toContain(`project: "notes"`);
	});
});

/** What the person is told with a server of their own on their own deployment. */
const own = (...lines: Array<string>) =>
	starting(
		checkout,
		home(
			["[mcp_servers.loopback]", 'url = "https://loopback.example.com/mcp"', ...lines, ""].join(
				"\n",
			),
		),
	).message;

describe("as a session starts", () => {
	it("tells the agent to reach the person through Loopback's tools, naming the project", () => {
		const { context } = starting(checkout);
		expect(context).toContain("Loopback inbox");
		expect(context).toContain("mcp__loopback: ask_question");
		expect(context).toContain("codex mcp login loopback");
	});

	it("says only what the hook can, leaving when to use each tool to its description", () => {
		const { context } = starting(checkout);
		expect(context.length).toBeLessThan(1000);
		expect(Object.keys(AGENT_OPERATIONS).filter((tool) => context.includes(tool))).toEqual([
			"ask_question",
		]);
	});

	it.each([
		["no config", undefined],
		["an empty one", ""],
		["another server", `[mcp_servers.github]\nurl = "${HOSTED}"\n`],
		["a server whose name only starts so", `[mcp_servers.loopback-old]\nurl = "${HOSTED}"\n`],
		["one commented out", `# [mcp_servers.loopback]\n# url = "${HOSTED}"\n`],
		[
			"the plugin's own settings",
			`[plugins."loopback@loopback".mcp_servers.loopback]\nenabled = true\n`,
		],
		["a word in a string", `note = "[mcp_servers.loopback]"\n`],
		["a server that isn't under mcp_servers", `[other]\nloopback = { url = "x" }\n`],
	])("tells the person nothing more with %s", (_, config) => {
		const { message, context } = starting(checkout, home(config));
		expect(message).toBeUndefined();
		expect(context).toBe(starting(checkout).context);
	});

	it.each([
		["a table", `model = "x"\n\n[mcp_servers.loopback]\nurl = "${HOSTED}" # ours\n`],
		["a table with a quoted name", `[mcp_servers."loopback"]\nurl = '${HOSTED}'\n`],
		["a table with spaces", `  [ mcp_servers . loopback ]\n  url="${HOSTED}"\n`],
		["an inline table", `[mcp_servers]\nloopback = { url = "${HOSTED}" }\n`],
		["a dotted key", `mcp_servers.loopback.url = "${HOSTED}"\n`],
		["a dotted key in its table", `[mcp_servers]\nloopback.url = "${HOSTED}"\n`],
		["a command in place of a URL", `[mcp_servers.loopback]\ncommand = "npx"\n`],
		["a table of its own inside it", `[mcp_servers.loopback.tools.x]\nenabled = true\n`],
		["Windows line ends", `[mcp_servers.loopback]\r\nurl = "${HOSTED}"\r\n`],
		[
			"its time and the hosted address",
			`[mcp_servers.loopback]\nurl = "${HOSTED}/"\ntool_timeout_sec = 3600\n`,
		],
	])("tells them a server of their own is used in place of the plugin's: %s", (_, config) => {
		const codexHome = home(config);
		const { message, context } = starting(checkout, codexHome);
		expect(message).toContain(join(codexHome, "config.toml"));
		expect(message).toContain("`codex mcp remove loopback`");
		expect(context).toBe(
			`${starting(checkout).context}\n\nThe person was told this as the session started: ${message}`,
		);
	});

	describe("where they point it at a deployment of their own", () => {
		it.each([["no time"], ["too short a time", "tool_timeout_sec = 300"]])(
			"says replies can be lost with %s set",
			(_, ...lines) => {
				expect(own(...lines)).toContain("`tool_timeout_sec = 3600`");
				expect(own(...lines)).not.toContain("remove");
			},
		);

		it.each([["tool_timeout_sec = 3600"], ["tool_timeout_sec = 7200.0 # two hours"]])(
			"says nothing with %s",
			(line) => {
				expect(own(line)).toBeUndefined();
			},
		);

		it("doesn't take another server's time for it", () => {
			expect(own("[mcp_servers.other]", "tool_timeout_sec = 3600")).toContain("3600");
		});
	});
});

describe("Codex's own question", () => {
	it("is turned to Loopback, with a way out where Loopback isn't connected", () => {
		const output = run("redirect-question.mjs", {
			hook_event_name: "PreToolUse",
			tool_name: "request_user_input",
		});

		expect(output?.hookSpecificOutput?.hookEventName).toBe("PreToolUse");
		expect(output?.hookSpecificOutput?.permissionDecision).toBe("deny");
		expect(output?.hookSpecificOutput?.permissionDecisionReason).toContain("ask_question");
		expect(output?.hookSpecificOutput?.permissionDecisionReason).toContain("in your reply");
	});
});

/** A line of Codex's session file: a message of `role`'s. */
const line = (role: string, text: string) =>
	JSON.stringify({
		type: "response_item",
		payload: { type: "message", role, content: [{ type: "output_text", text }] },
	});

/** A session file of Codex's with these lines. */
const session = (...lines: ReadonlyArray<string>) => {
	const path = join(mkdtempSync(join(root, "session-")), "rollout.jsonl");
	writeFileSync(path, `${lines.join("\n")}\n`);

	return path;
};

/** What Codex writes to its session file around a turn's last message. */
const around = (text: string) => [
	JSON.stringify({ type: "session_meta", payload: {} }),
	line("assistant", "An earlier turn's words."),
	line("user", "Go on."),
	line("assistant", text),
	JSON.stringify({ type: "event_msg", payload: { type: "token_count" } }),
];

/**
 * What the turn-end hook prints for a turn that ended with a message, which the session file has as the
 * model wrote it: the same, unless `file` is another.
 */
const ending = (
	message: string | null | undefined,
	stopHookActive?: boolean,
	file: string | null | undefined = session(...around(message ?? "")),
) =>
	run("turn-end.mjs", {
		hook_event_name: "Stop",
		...(message === undefined ? undefined : { last_assistant_message: message }),
		...(stopHookActive === undefined ? undefined : { stop_hook_active: stopHookActive }),
		...(file === undefined ? undefined : { transcript_path: file }),
	});

describe("a turn's end", () => {
	it("is sent back when it asks the person something, with a way out where Loopback isn't connected", () => {
		const output = ending("The tests pass.\n\nShould I push?", false);
		expect(output?.decision).toBe("block");
		expect(output?.reason).toContain("ask_question");
		expect(output?.reason).toContain("end your turn");
	});

	it("is left alone once it has been sent back, so it can't go round", () => {
		expect(ending("Should I push?", true)).toBeUndefined();
	});

	it("is left alone when Codex doesn't say whether it was sent back", () => {
		expect(ending("Should I push?")).toBeUndefined();
	});

	it.each([
		["asks nothing", "Done. The tests pass."],
		["has no message", undefined],
		["has a null message", null],
		["is empty", ""],
	])("is left alone when it %s", (_, message) => {
		expect(ending(message, false)).toBeUndefined();
	});

	it("is left alone with a plan in it, which Codex puts to the person itself", () => {
		const plan = "<proposed_plan>\n# Plan\n\nMove the port.\n</proposed_plan>\n\nShall I start?";
		expect(ending(plan, false)).toBeUndefined();
	});

	// In plan mode Codex takes the plan out of the message it gives a hook, and not out of its session file.
	it("is left alone with a plan that Codex took out of its message", () => {
		const whole = "Here it is.\n\n<proposed_plan>\n# Plan\n</proposed_plan>\n\nShall I start?";
		const given = "Here it is.\n\n\nShall I start?";
		expect(ending(given, false, session(...around(whole)))).toBeUndefined();
	});

	it("is left alone when Codex names no session file", () => {
		const event = {
			hook_event_name: "Stop",
			last_assistant_message: "Should I push?",
			stop_hook_active: false,
		};

		expect(run("turn-end.mjs", event)).toBeUndefined();
		expect(run("turn-end.mjs", { ...event, transcript_path: null })).toBeUndefined();
	});

	it("is left alone when the session file can't be read", () => {
		expect(ending("Should I push?", false, join(root, "missing.jsonl"))).toBeUndefined();
		expect(ending("Should I push?", false, root)).toBeUndefined();
	});

	it.each([
		["is empty", []],
		["isn't JSON", ["Should I push?"]],
		["ends partway through a line", [line("assistant", "Should I push?"), '{"type":"resp']],
		["has no message of the agent's", [line("user", "Should I push?")]],
		["has another message last", [line("assistant", "Should I push?"), line("assistant", "Yes.")]],
		[
			"has lines of another shape",
			["null", "[]", '"text"', '{"type":"message","role":"assistant","text":"Should I push?"}'],
		],
		[
			"has content of another shape",
			[
				'{"type":"response_item","payload":{"type":"message","role":"assistant","content":"Should I push?"}}',
			],
		],
	])("is left alone when the session file %s", (_, lines) => {
		expect(ending("Should I push?", false, session(...lines))).toBeUndefined();
	});

	it("is sent back when it only mentions a plan's tag in code", () => {
		expect(ending("It is in `<proposed_plan>`.\n\nShall I start?", false)?.decision).toBe("block");
	});
});

// A hook that fails shows the person an error, so it says nothing to what it can't read.
describe("an event a hook can't read", () => {
	it.each([["turn-end.mjs"], ["session-start.mjs"]])("doesn't fail %s", (hook) => {
		for (const input of ["", "{", "null", "[]", '"text"', "{}"]) {
			const output = runRaw(hook, input, { CODEX_HOME: home() });
			expect(output?.decision).toBeUndefined();
		}
	});
});
