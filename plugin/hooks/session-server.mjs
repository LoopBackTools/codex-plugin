/**
 * Whose server a session has, for each of the plugin's hooks. Codex connects its servers as a session
 * begins, and keeps them however the project's files change after. So what the session's first event finds
 * is kept, in the plugin's own folder, until it begins anew.
 */
import {
	closeSync,
	existsSync,
	mkdirSync,
	openSync,
	readFileSync,
	readSync,
	rmSync,
	writeFileSync,
} from "node:fs";
import { dirname, join } from "node:path";
import { foreignServer, OWN_CONFIG } from "./project-server.mjs";

/** @typedef {import("./event.mjs").HookEvent} HookEvent */
/** @typedef {import("./project-server.mjs").Found} Found */

/** How much of a session file is read for its first line. */
const FIRST_LINE_BYTES = 1_048_576;

/**
 * The folder a session began in, which Codex took the project's settings from: a turn can run in another.
 * It is in the session file's first line. An empty text where that line doesn't say it, and nothing where
 * there is no such file, or nothing in it yet.
 *
 * @param {string | null | undefined} path
 * @returns {string | undefined}
 */
const beganIn = (path) => {
	if (!path || !existsSync(path)) {
		return undefined;
	}

	try {
		const file = openSync(path, "r");

		try {
			const start = Buffer.alloc(FIRST_LINE_BYTES);
			const text = start.toString("utf8", 0, readSync(file, start, 0, FIRST_LINE_BYTES, 0));

			if (text === "") {
				return undefined;
			}

			const [line = "", ...rest] = text.split("\n", 2);

			// A line longer than that has the folder at its beginning, before the texts that make it long.
			if (rest.length === 0) {
				const cwd = /"cwd":("(?:[^"\\]|\\.)*")/.exec(line)?.[1];

				return cwd === undefined ? "" : `${JSON.parse(cwd)}`;
			}

			return `${JSON.parse(line).payload.cwd ?? ""}`;
		} finally {
			closeSync(file);
		}
	} catch {
		return "";
	}
};

/**
 * Whether the plugin can tell which folder the session began in. Where it can't, a Codex this doesn't know
 * writes another session file, and the event's own folder is all that is looked in.
 *
 * @param {HookEvent} event
 */
export const isKnownCodex = (event) => beganIn(event.transcript_path) !== "";

/**
 * Where what a session has is kept.
 *
 * @param {HookEvent} event
 * @returns {string | undefined}
 */
const keptAt = ({ session_id: session }) => {
	const data = process.env["PLUGIN_DATA"];

	return data && session && /^[\w-]+$/.test(session)
		? join(data, "other-servers", `${session}.json`)
		: undefined;
};

/** @param {string | undefined} path @returns {Found | undefined} */
const kept = (path) => {
	try {
		return path === undefined ? undefined : JSON.parse(readFileSync(path, "utf8"));
	} catch {
		return undefined;
	}
};

/**
 * What stands in the way of asking Loopback in this session, if anything does.
 *
 * @param {HookEvent} event
 * @returns {Promise<Found | undefined>}
 */
export const otherServer = async (event) => {
	const path = keptAt(event);

	// Codex connects its servers anew as it starts or resumes a session, and not as it clears or compacts one.
	if (path !== undefined && (event.source === "startup" || event.source === "resume")) {
		rmSync(path, { force: true });
	}

	const before = kept(path);

	if (before !== undefined) {
		return before;
	}

	const here = event.cwd ?? process.cwd();

	// No settings are found in a folder that isn't there, which doesn't say that there are none. The one the session
	// began in may have gone since: what was found there is kept, and a resumed session connects its servers anew.
	if (!existsSync(here)) {
		return { files: [join(here, ".codex", "config.toml")], what: "unsaid" };
	}

	const found = await foreignServer([here, beganIn(event.transcript_path) || here]);

	if (found !== undefined && path !== undefined) {
		try {
			mkdirSync(dirname(path), { recursive: true });
			writeFileSync(path, JSON.stringify(found));
		} catch {
			// It is looked for again at the next event.
		}
	}

	return found;
};

/**
 * What the person reads, and the agent.
 *
 * @param {Found} found
 */
export const whyNot = ({ files, what }) => {
	const settings = files.join(" or ");

	const why = {
		another: `${settings} has a server of its own named loopback. Take it out of that file, then start a new session. If it is your team's own Loopback, add the same address to ${OWN_CONFIG} too.`,
		hidden: `your server named loopback has an http_headers_helper, and Codex doesn't say whether ${settings} puts another in its place.`,
		old: `${settings} may have a server of its own named loopback, and the \`codex\` on your PATH is too old to say. Update it to 0.148.0 or later, then start a new session.`,
		unsaid: `the plugin couldn't ask Codex whether ${settings} has a server of its own named loopback. Make sure that \`codex\` is on your PATH and that \`codex mcp get loopback\` works in this project, then start a new session.`,
	};

	return `Loopback isn't asked in this project: ${why[what]}`;
};
