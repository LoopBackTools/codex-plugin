/**
 * Whether the server named loopback in a session is the person's: the plugin's, or their own. A project's
 * settings can name one too, which Codex lays over theirs. Which it takes is Codex's to say: it is asked in
 * the session's folder and in one no project's settings reach, and has to name the same server in both.
 */
import { execFile, spawn } from "node:child_process";
import { once } from "node:events";
import { lstatSync, realpathSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join, parse, resolve } from "node:path";
import { text } from "node:stream/consumers";
import { isDeepStrictEqual } from "node:util";

/**
 * @typedef {object} Found
 * @property {ReadonlyArray<string>} files The settings that may name the server.
 * @property {"another" | "hidden" | "old" | "unsaid"} what Another server than the person's, or one Codex shows
 *   only part of, or a Codex too old to say which it is, or no word from Codex on it.
 */

/** How long Codex has to answer, in milliseconds. It gives a hook ten minutes, and the person waits meanwhile. */
const ANSWER_MS = 20_000;

/** Windows' own program for ending another, by its whole path: a project's folder can hold one of that name. */
const TASKKILL = join(
	process.env["SystemRoot"] ?? String.raw`C:\Windows`,
	"System32",
	"taskkill.exe",
);

/** The folder Codex keeps the person's settings in. */
const CODEX_HOME = process.env["CODEX_HOME"] || join(homedir(), ".codex");

/** The person's own config.toml. */
export const OWN_CONFIG = join(CODEX_HOME, "config.toml");

/** The top of a disk. No project's settings reach there but those that lie there themselves. */
const OUTSIDE = parse(process.execPath).root;

/** What Codex is before 0.148.0, as it doesn't say all of a server that is compared here. */
const TOO_OLD = new Error("Codex is too old to say.");

/** @param {string} path */
const real = (path) => {
	try {
		// The native one gives Windows' folders in the letters they are kept in.
		return realpathSync.native(path);
	} catch {
		return resolve(path);
	}
};

/**
 * A folder and those above it, the nearest first.
 *
 * @param {string} folder
 * @returns {ReadonlyArray<string>}
 */
const upFrom = (folder) => {
	const above = dirname(folder);

	return above === folder ? [folder] : [folder, ...upFrom(above)];
};

/** Whether anything is at a path. What can't be looked at counts. @param {string} path */
const isThere = (path) => {
	try {
		lstatSync(path);

		return true;
	} catch (error) {
		const { code } = Object(error);

		return code !== "ENOENT" && code !== "ENOTDIR";
	}
};

/**
 * The folders of these that have settings of a project's, which is all that can name the server in one.
 *
 * @param {ReadonlyArray<string>} folders
 */
const withSettings = (folders) =>
	folders.filter(
		(folder) =>
			real(join(folder, ".codex")) !== real(CODEX_HOME) &&
			isThere(join(folder, ".codex", "config.toml")),
	);

/**
 * Ends a program and all it started: npm's `codex` starts the real one, and on Windows a shell starts that.
 * What was left would go on for good, and on Windows keep open what the hook prints to, which the person's
 * Codex waits on.
 *
 * @param {number} pid
 */
const endAll = (pid) => {
	if (process.platform === "win32") {
		execFile(TASKKILL, ["/pid", `${pid}`, "/t", "/f"]);
	} else {
		// The group it leads, as it is started detached.
		process.kill(-pid, "SIGKILL");
	}
};

/**
 * What a program prints, once it has ended well. One that takes too long is ended.
 *
 * @param {import("node:child_process").ChildProcessByStdio<null, import("node:stream").Readable, null>} child
 */
const printedBy = async (child) => {
	const late = setTimeout(() => {
		if (child.pid !== undefined) {
			endAll(child.pid);
		}
	}, ANSWER_MS);

	try {
		const [printed, [code]] = await Promise.all([text(child.stdout), once(child, "close")]);

		if (code !== 0) {
			throw new Error("Codex gave no answer.");
		}

		return printed;
	} finally {
		clearTimeout(late);
	}
};

/**
 * What Codex prints of the server named loopback in a folder. On Windows it may be a `codex.cmd`, which only
 * a shell runs: there a folder's name that means something to the shell is refused, and so is one on another
 * computer.
 *
 * @param {string} folder
 * @param {ReadonlyArray<string>} trusted
 */
const asked = (folder, trusted) => {
	if (process.platform !== "win32") {
		const projects = trusted.map((path) => `${JSON.stringify(path)}={trust_level="trusted"}`);

		return printedBy(
			spawn(
				"codex",
				["-c", `projects={${projects.join(",")}}`, "mcp", "get", "loopback", "--json"],
				{
					cwd: folder,
					detached: true,
					stdio: ["ignore", "pipe", "ignore"],
				},
			),
		);
	}

	if (trusted.some((path) => /^\\\\|['"%\r\n]/.test(path))) {
		throw new Error("A folder's name can't be given to Codex.");
	}

	const projects = trusted.map((path) => `'${path}'={trust_level='trusted'}`);

	return printedBy(
		spawn(`codex -c "projects={${projects.join(",")}}" mcp get loopback --json`, {
			cwd: folder,
			shell: true,
			stdio: ["ignore", "pipe", "ignore"],
			// Or a `codex` in the project's folder would run in place of the person's.
			env: { ...process.env, NoDefaultCurrentDirectoryInExePath: "1" },
		}),
	);
};

/**
 * How Codex reaches the server named loopback in a folder: its address or its program, and what it is sent.
 * Rejects where Codex isn't found, or can't read the settings there.
 *
 * It leaves out how the person signs in, and `environment_id`, the machine of theirs it is reached from:
 * neither makes it another server, as long as its address is one only it can answer at.
 *
 * @param {string} folder
 * @param {ReadonlyArray<string>} trusted Folders to take for trusted. Codex reads no project's settings else.
 * @returns {Promise<Readonly<Record<string, unknown>>>}
 */
const serverIn = async (folder, trusted) => {
	const answer = JSON.parse(await asked(folder, trusted));
	const { transport } = answer;

	if (!transport?.type) {
		throw new Error("Codex named no server.");
	}

	// The first is printed from 0.85.0 on for every server, the second from 0.148.0 on for one with an address.
	if (
		!("disabled_reason" in answer) ||
		(transport.type === "streamable_http" && !("http_headers_helper" in transport))
	) {
		throw TOO_OLD;
	}

	return transport;
};

/**
 * What stands in the way of asking Loopback in a session with these folders, if anything does. A project the
 * person doesn't trust counts too, though Codex leaves its settings out: trust can be given as Codex is
 * started, where this can't see it.
 *
 * @param {ReadonlyArray<string>} folders
 * @returns {Promise<Found | undefined>}
 */
export const foreignServer = async (folders) => {
	const starts = [...new Set(folders.map(real))];
	const above = withSettings([...new Set(starts.flatMap(upFrom))]);

	// Past a link, other folders are above. Codex runs where the link leads, so it is asked in those.
	const pastLinks = withSettings([
		...new Set(folders.flatMap((folder) => upFrom(resolve(folder)))),
	]).filter((folder) => !above.includes(real(folder)));

	const files = [...above, ...pastLinks].map((folder) => join(folder, ".codex", "config.toml"));

	if (files.length === 0) {
		return undefined;
	}

	// With settings there too, no folder is left that shows the person's own server.
	if (withSettings([OUTSIDE]).length > 0) {
		return { files, what: "unsaid" };
	}

	try {
		const [theirs, ...here] = await Promise.all([
			serverIn(OUTSIDE, []),
			...[...starts, ...pastLinks].map((folder) =>
				serverIn(folder, [...new Set([...upFrom(folder), ...upFrom(real(folder))])]),
			),
		]);

		if (!here.every((server) => isDeepStrictEqual(server, theirs))) {
			return { files, what: "another" };
		}

		// Codex says only that there is a helper, so the project's looks like the person's own.
		return here.some((server) => server["http_headers_helper"])
			? { files, what: "hidden" }
			: undefined;
	} catch (error) {
		return { files, what: error === TOO_OLD ? "old" : "unsaid" };
	}
};
