/**
 * Whether the server named loopback in a session is the person's: the plugin's, or their own. A project's
 * settings can name one too, which Codex lays over theirs. Which it takes is Codex's to say: it is asked in
 * the session's folder and in one no project's settings reach, and has to name the same server in both.
 */
import { exec, execFile } from "node:child_process";
import { lstatSync, realpathSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { isDeepStrictEqual, promisify } from "node:util";

/**
 * @typedef {object} Found
 * @property {ReadonlyArray<string>} files The settings that may name the server.
 * @property {"another" | "hidden" | "unsaid"} what Another server than the person's, or one Codex shows only
 *   part of, or no word from Codex on which it is.
 */

/** How long Codex has to answer, in milliseconds. */
const ANSWER_MS = 20_000;

/** The folder Codex keeps the person's settings in. */
const CODEX_HOME = process.env["CODEX_HOME"] || join(homedir(), ".codex");

/** The person's own config.toml. */
export const OWN_CONFIG = join(CODEX_HOME, "config.toml");

/** The plugin's own folder, which is in no project. */
const OUTSIDE = import.meta.dirname;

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
 * What Codex prints of the server named loopback in a folder. On Windows it may be a `codex.cmd`, which only
 * a shell runs: there a folder's name that means something to the shell is refused.
 *
 * @param {string} folder
 * @param {ReadonlyArray<string>} trusted
 */
const asked = (folder, trusted) => {
	const options = { cwd: folder, timeout: ANSWER_MS };

	if (process.platform !== "win32") {
		const projects = trusted.map((path) => `${JSON.stringify(path)}={trust_level="trusted"}`);

		return promisify(execFile)(
			"codex",
			["-c", `projects={${projects.join(",")}}`, "mcp", "get", "loopback", "--json"],
			options,
		);
	}

	if (trusted.some((path) => /['"%\r\n]/.test(path))) {
		throw new Error("A folder's name can't be given to Codex.");
	}

	const projects = trusted.map((path) => `'${path}'={trust_level='trusted'}`);

	return promisify(exec)(`codex -c "projects={${projects.join(",")}}" mcp get loopback --json`, {
		...options,
		// Or a `codex` in the project's folder would run in place of the person's.
		env: { ...process.env, NoDefaultCurrentDirectoryInExePath: "1" },
	});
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
	const { transport } = JSON.parse((await asked(folder, trusted)).stdout);

	if (!transport?.type) {
		throw new Error("Codex named no server.");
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
	} catch {
		return { files, what: "unsaid" };
	}
};
