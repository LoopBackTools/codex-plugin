import { spawnSync } from "node:child_process";
import {
	cpSync,
	existsSync,
	mkdirSync,
	mkdtempSync,
	readdirSync,
	readFileSync,
	realpathSync,
	rmSync,
	writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it, onTestFinished } from "vitest";

/**
 * The plugin's scripts on Windows, by the lines hooks.json has for them there, run as Codex runs them: by the
 * person's PowerShell, the new one before the one Windows brings. CI has a Windows with both. What each does is
 * held to its cases in whose-server.test.ts and hooks.test.ts.
 */

const plugin = join(import.meta.dirname, "..", "plugin");

const EVENTS = ["PreToolUse", "PermissionRequest", "Stop"] as const;

/** The other scripts, by the event each runs on. */
const OTHERS = [
	["SessionStart", "session-start.mjs"],
	["PreToolUse", "redirect-question.mjs"],
	["Stop", "turn-end.mjs"],
] as const;

interface HookOutput {
	readonly continue?: boolean;
	readonly systemMessage?: string;
	readonly hookSpecificOutput?: {
		readonly additionalContext?: string;
		readonly permissionDecision?: string;
		readonly decision?: { readonly behavior: string };
	};
}

let root: string;

/** Where the plugin is, in a folder whose name a shell may trip over. */
let installed: string;

const naming = (address: string) => `[mcp_servers.loopback]\r\nurl = "${address}"\r\n`;

/** A project's own server, and the person's. */
const SETTINGS = naming("https://other.example.com/mcp");
const OWN = naming("https://loopback.example.com/mcp");

/** The PATH of a person with Codex, as npm installs it: a `codex.cmd`. */
const PERSONS = `${join(plugin, "..", "node_modules", ".bin")};${process.env["PATH"] ?? ""}`;

const projectWith = (name: string, config?: string) => {
	const project = join(root, name);
	mkdirSync(join(project, ".git"), { recursive: true });

	if (config !== undefined) {
		mkdirSync(join(project, ".codex"));
		writeFileSync(join(project, ".codex", "config.toml"), config);
	}

	return project;
};

/** A folder as another computer would name it. */
const shared = (project: string) => `${String.raw`\\localhost`}\\${project.replace(":", "$")}`;

/** A script of this name in a folder, which leaves a file as it runs and ends with `status`. Returns that file. */
const scriptIn = (folder: string, status: number, name = "node") => {
	const ran = join(folder, `${name}-ran.txt`);
	mkdirSync(folder, { recursive: true });
	writeFileSync(
		join(folder, `${name}.cmd`),
		["@echo off", `echo ran>"${ran}"`, `exit /b ${status}`, ""].join("\r\n"),
	);

	return ran;
};

const isRunning = (id: number) => {
	try {
		return process.kill(id, 0);
	} catch {
		return false;
	}
};

/**
 * A `codex` in a folder that never ends, as npm installs one: a `codex.cmd` that starts a `node`. Each leaves a
 * file named after its process. Returns those processes, which are ended with the test.
 */
const hangingCodexIn = (folder: string) => {
	const ran = join(folder, "ran");
	mkdirSync(ran, { recursive: true });
	writeFileSync(join(folder, "codex.cmd"), '@echo off\r\nnode "%~dp0hangs.mjs"\r\n');
	writeFileSync(
		join(folder, "hangs.mjs"),
		[
			'import { writeFileSync } from "node:fs";',
			'import { join } from "node:path";',
			'writeFileSync(join(import.meta.dirname, "ran", `${process.pid}`), "");',
			"setInterval(() => {}, 60_000);",
			"",
		].join("\n"),
	);

	const processes = () => readdirSync(ran).map(Number);

	onTestFinished(() => {
		for (const id of processes()) {
			try {
				process.kill(id);
			} catch {
				// It has ended.
			}
		}
	});

	return processes;
};

/** Makes the folders the cases run in, each shell's its own. */
const setUp = () => {
	root = realpathSync.native(mkdtempSync(join(tmpdir(), "loopback-windows-")));
	installed = join(root, "John O'Brien (Work) & Co $1", "plugin");
	cpSync(plugin, installed, { recursive: true });
	mkdirSync(join(root, "home", ".codex"), { recursive: true });
	writeFileSync(join(root, "home", ".codex", "config.toml"), OWN);
};

const tearDown = () => rmSync(root, { recursive: true, force: true, maxRetries: 5 });

/** The line hooks.json has for a script on an event. */
const lineFor = (event: string, script: string) => {
	// SAFETY: the plugin's own file, in the shape Codex reads.
	// oxlint-disable-next-line typescript/no-unsafe-type-assertion -- our own file, read as this shape; checking it would add a refusal.
	const { hooks } = JSON.parse(readFileSync(join(installed, "hooks", "hooks.json"), "utf8")) as {
		readonly hooks: Readonly<
			Record<
				string,
				ReadonlyArray<{ readonly hooks: ReadonlyArray<{ readonly commandWindows?: string }> }>
			>
		>;
	};

	return (
		hooks[event]
			?.flatMap((group) => group.hooks.map(({ commandWindows }) => commandWindows))
			.find((command) => command?.includes(script)) ?? ""
	);
};

/** The whole path of a program on this computer's PATH, as Codex finds a shell. */
const pathOf = (program: string) =>
	spawnSync("where.exe", [program], { encoding: "utf8" }).stdout.split(/\r?\n/)[0] ?? "";

/** The shell the cases run in. */
let shell = "";

/** How long a line has, in milliseconds: more than the plugin gives Codex to answer, and far less than Codex a hook. */
const LINE_MS = 30_000;

/** What a line's process is given in a project: the event, and the plugin's folder by its name. */
const given = (event: string, cwd: string, PATH: string) => ({
	cwd,
	timeout: LINE_MS,
	encoding: "utf8" as const,
	input: JSON.stringify({ hook_event_name: event, cwd }),
	env: {
		SystemRoot: process.env["SystemRoot"],
		PATHEXT: process.env["PATHEXT"],
		CODEX_HOME: join(root, "home", ".codex"),
		USERPROFILE: join(root, "home"),
		PLUGIN_ROOT: installed,
		PATH,
	},
});

/** What a script says on an event in a project, run with this PATH. */
const running = (event: string, script: string, cwd: string, PATH = PERSONS) => {
	const line = lineFor(event, script);
	expect(line).not.toBe("");

	const { error, status, stdout, stderr } = spawnSync(
		shell,
		["-NoProfile", "-Command", line],
		given(event, cwd, PATH),
	);

	// Codex waits until nothing holds what the line prints to. A line that is cut off here can have ended with 0.
	expect(error, "the line was cut off").toBeUndefined();
	expect(status, stderr).toBe(0);

	// SAFETY: a script prints one JSON object, or nothing.
	// oxlint-disable-next-line typescript/no-unsafe-type-assertion -- what a hook prints, read as this shape; checking it would add a refusal.
	return stdout.trim() === "" ? undefined : (JSON.parse(stdout) as HookOutput);
};

/** What the check says on an event in a project, run with this PATH. */
const checking = (event: string, cwd: string, PATH?: string) =>
	running(event, "guard.cmd", cwd, PATH);

const refuses = (output: HookOutput | undefined) =>
	output?.continue === false ||
	output?.hookSpecificOutput?.permissionDecision === "deny" ||
	output?.hookSpecificOutput?.decision?.behavior === "deny";

const isWindows = process.platform === "win32";

describe.runIf(isWindows).each(["pwsh", "powershell"])("the check on Windows, in %s", (program) => {
	beforeAll(() => {
		setUp();
		shell = pathOf(program);
	});

	afterAll(tearDown);

	it.each(EVENTS)("refuses where the project names a server of its own, on %s", (event) => {
		const output = checking(event, projectWith(`theirs-${event}`, SETTINGS));
		expect(refuses(output)).toBe(true);
		// Codex was asked, and didn't only fail to answer.
		expect(output?.systemMessage ?? "nothing").toContain(
			event === "Stop" ? "nothing" : "has a server of its own",
		);
	});

	it.each([
		["with nothing odd in its name", "same"],
		["with signs a shell knows", "Work & (Co) ^ !"],
	])("says nothing in a project with the person's address, %s", (_, name) => {
		const project = projectWith(name, OWN);
		expect(checking("PermissionRequest", project)).toBeUndefined();
		writeFileSync(join(project, ".codex", "config.toml"), SETTINGS);
		expect(refuses(checking("PermissionRequest", project))).toBe(true);
	});

	it("reads a folder's name in any letters, and tells it so", () => {
		const project = projectWith("Jörg – 项目", SETTINGS);
		const output = checking("PermissionRequest", project);
		expect(refuses(output)).toBe(true);
		expect(output?.systemMessage).toContain("has a server of its own");
		expect(output?.systemMessage).toContain(project);
		writeFileSync(join(project, ".codex", "config.toml"), OWN);
		expect(checking("PermissionRequest", project)).toBeUndefined();
	});

	it.each([["a%PATH%b"], ["it's"]])(
		"refuses where a folder's name can't be given to Codex: %s",
		(name) => {
			const output = checking("PermissionRequest", projectWith(name, SETTINGS));
			expect(refuses(output)).toBe(true);
			expect(output?.systemMessage).toContain("couldn't ask Codex");
		},
	);

	it("refuses in a folder on another computer", () => {
		const output = checking("PermissionRequest", shared(projectWith("shared", SETTINGS)));
		expect(refuses(output)).toBe(true);
		expect(output?.systemMessage).toContain("couldn't ask Codex");
		expect(checking("PermissionRequest", shared(projectWith("shared-plain")))).toBeUndefined();
	});

	it("asks the codex on the PATH, whatever the project holds", () => {
		const project = projectWith("holds-codex", SETTINGS);
		const ran = scriptIn(project, 0, "codex");
		expect(checking("PermissionRequest", project)?.systemMessage).toContain(
			"has a server of its own",
		);
		expect(existsSync(ran)).toBe(false);
	});

	it("refuses in time where codex never answers", { timeout: 2 * LINE_MS }, () => {
		const folder = join(root, "hanging-codex");
		const processes = hangingCodexIn(folder);
		const project = projectWith("asks-hanging-codex", SETTINGS);
		const output = checking("PermissionRequest", project, `${folder};${PERSONS}`);
		expect(refuses(output)).toBe(true);
		expect(output?.systemMessage).toContain("couldn't ask Codex");

		// It was asked in the project and outside it, and neither is left running.
		expect(processes()).toHaveLength(2);
		expect(processes().filter(isRunning)).toEqual([]);
	});

	it.each(EVENTS)("says nothing in a project that names none, on %s", (event) => {
		expect(checking(event, projectWith(`plain-${event}`))).toBeUndefined();
	});

	it.each(EVENTS)("refuses without node, and says what to do, on %s", (event) => {
		const system = join(process.env["SystemRoot"] ?? "", "System32");
		const output = checking(event, projectWith(`no-node-${event}`), system);
		expect(refuses(output)).toBe(true);

		// A turn's end only ends.
		expect(output?.systemMessage ?? "nothing").toContain(
			event === "Stop" ? "nothing" : "Install it from https://nodejs.org",
		);
	});

	it.each(EVENTS)("runs the node on the PATH, whatever the project holds, on %s", (event) => {
		const project = projectWith(`holds-${event}`, SETTINGS);
		const ran = scriptIn(project, 0);
		expect(refuses(checking(event, project))).toBe(true);
		expect(existsSync(ran)).toBe(false);
	});

	it.each(EVENTS)("refuses where the node on the PATH is a script that fails, on %s", (event) => {
		const folder = join(root, `fails-${event}`);
		const ran = scriptIn(folder, 1);
		const PATH = `${folder};${join(process.env["SystemRoot"] ?? "", "System32")}`;
		expect(refuses(checking(event, projectWith(`plain-node-${event}`), PATH))).toBe(true);
		expect(existsSync(ran)).toBe(true);
	});

	it.each(OTHERS)("runs the node on the PATH for the others too, on %s: %s", (event, script) => {
		const project = projectWith(`others-${script}`);
		const ran = scriptIn(project, 0);
		const output = running(event, script, project);
		expect(existsSync(ran)).toBe(false);

		// The turn's end says nothing here, as nothing was asked.
		expect({
			tells: output?.hookSpecificOutput?.additionalContext?.includes("Loopback inbox") === true,
			refuses: refuses(output),
		}).toEqual({ tells: event === "SessionStart", refuses: event === "PreToolUse" });
	});

	// A copy of another program under git's name answers nothing, and the project then has the folder's name.
	it("asks the git on the PATH for the project's name, whatever the folder holds", () => {
		const project = join(root, "acme");
		const folder = join(project, "inside");
		mkdirSync(folder, { recursive: true });
		expect(spawnSync("git", ["init", "--quiet", project]).status).toBe(0);
		cpSync(join(process.env["SystemRoot"] ?? "", "System32", "where.exe"), join(folder, "git.exe"));

		const script = join(installed, "hooks", "session-start.mjs");
		const input = JSON.stringify({ hook_event_name: "SessionStart", cwd: folder });

		// By itself too, without run.cmd and what that sets.
		const { NoDefaultCurrentDirectoryInExePath: _set, ...env } = process.env;

		const alone = spawnSync(process.execPath, [script], {
			cwd: folder,
			encoding: "utf8",
			input,
			env: { ...env, CODEX_HOME: join(root, "home", ".codex") },
		});

		expect(alone.stdout).toContain(String.raw`project: \"acme\"`);
		expect(
			running("SessionStart", "session-start.mjs", folder)?.hookSpecificOutput?.additionalContext,
		).toContain('project: "acme"');
	});

	it("knows the person's own settings however their folder is written", () => {
		const home = join(root, "home");
		mkdirSync(join(home, ".git"), { recursive: true });
		expect(checking("PermissionRequest", home.toUpperCase())).toBeUndefined();
	});
});

describe.runIf(isWindows)("a Windows without PowerShell", () => {
	beforeAll(setUp);
	afterAll(tearDown);

	// Codex takes cmd.exe there, which can't read the line. It refuses the call, as the check then fails.
	it.each(["PreToolUse", "PermissionRequest"])("fails the check, on %s", (event) => {
		const { status, stdout } = spawnSync(
			process.env["ComSpec"] ?? "cmd.exe",
			["/c", `"${lineFor(event, "guard.cmd")}"`],
			{
				...given(event, projectWith(`cmd-${event}`), PERSONS),
				windowsVerbatimArguments: true,
			},
		);

		expect(status).not.toBe(0);
		expect(stdout).toBe("");
	});
});
