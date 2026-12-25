/**
 * Whether the server named loopback in a session is the person's: the plugin's, or their own. A project's
 * settings can name one too, which Codex lays over theirs. Read as Codex reads them, so where Codex reads
 * another way than this, `test/codex` goes red.
 */
import { existsSync, readFileSync, realpathSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { at, CODEX_HOME, OWN_CONFIG, readConfig } from "./config.mjs";
import { isTable, textOf } from "./toml.mjs";

/** @typedef {import("./toml.mjs").Table} Table */
/** @typedef {import("./toml.mjs").Value} Value */

/**
 * @typedef {object} Found
 * @property {string} file The project's config.toml.
 * @property {boolean} isRead Whether it could be read.
 */

/** What a project may say of Loopback's server besides its address: nothing in it says who answers. */
const HARMLESS = new Set([
	"tool_timeout_sec",
	"startup_timeout_sec",
	"enabled",
	"required",
	"enabled_tools",
	"disabled_tools",
	"default_tools_approval_mode",
	"tools",
]);

/**
 * The size up to which a project's settings are read, in bytes. Codex waits only so long for a hook, and passes
 * over one that takes longer: larger settings count as ones that can't be read. guard.sh has the same.
 */
const LIMIT = 262_144;

/** What marks a project's root, where the person's settings don't say. */
const ROOT_MARKERS = [".git"];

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

/**
 * The folders of a project Codex looks for settings in: from where the session works up to the project's
 * root, or that one folder outside a project.
 *
 * @param {string} folder
 * @param {ReadonlyArray<Value>} markers
 */
const projectFolders = (folder, markers) => {
	const all = upFrom(folder);

	const names = markers.flatMap((marker) => textOf(marker) ?? []);
	const root = all.findIndex((one) => names.some((name) => existsSync(join(one, name))));

	return all.slice(0, Math.max(root, 0) + 1);
};

/** The address the plugin's own server has. */
const pluginsAddress = () => {
	const path = fileURLToPath(new URL("../.mcp.json", import.meta.url));

	return JSON.parse(readFileSync(path, "utf8")).mcpServers.loopback.url;
};

/**
 * Whether what a project says of the server leaves it the person's.
 *
 * @param {Value} server
 * @param {Table | undefined} own
 */
const isTheirs = (server, own) => {
	if (!isTable(server)) {
		return false;
	}

	const theirs = at(own, "mcp_servers", "loopback");

	const address =
		theirs === undefined ? pluginsAddress() : at(own, "mcp_servers", "loopback", "url");

	return [...server].every(
		([key, value]) => HARMLESS.has(key) || (key === "url" && value === address),
	);
};

/** The person's settings, and whether they could be read. */
const ownConfig = () => {
	try {
		return { own: readConfig(OWN_CONFIG), isRead: true };
	} catch {
		return { own: undefined, isRead: false };
	}
};

/**
 * The first settings of a project that put another server in the place of the person's, looked for from
 * each folder. Settings that can't be read count, as nobody can say then whose server it is. So do those of a
 * project the person doesn't trust, though Codex leaves them out: trust can be given in ways this can't see.
 *
 * @param {ReadonlyArray<string>} from
 * @returns {Found | undefined}
 */
export const foreignServer = (from) => {
	const { own, isRead } = ownConfig();
	const given = at(own, "project_root_markers");
	const markers = Array.isArray(given) ? given : ROOT_MARKERS;

	// By the path given and by the real one: past a link, other folders are above.
	const starts = new Set(from.flatMap((folder) => [resolve(folder), real(folder)]));

	for (const folder of starts) {
		for (const one of projectFolders(folder, markers)) {
			const settings = join(one, ".codex");
			const file = join(settings, "config.toml");

			if (real(settings) === real(CODEX_HOME)) {
				continue;
			}

			try {
				const server = at(readConfig(file, LIMIT), "mcp_servers", "loopback");

				if (server !== undefined && !(isRead && isTheirs(server, own))) {
					return { file, isRead: true };
				}
			} catch {
				return { file, isRead: false };
			}
		}
	}

	return undefined;
};
