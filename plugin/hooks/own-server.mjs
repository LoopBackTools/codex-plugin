/**
 * An MCP server of the person's own named loopback, which Codex uses in place of the plugin's, read
 * from their config.toml. Only what this needs of TOML is read: the tables, and a few keys in them.
 */

/**
 * @typedef {object} OwnServer
 * @property {string | undefined} url
 * @property {number | undefined} seconds The time Codex gives one of its calls.
 */

/** A table's header, with any comment after it. */
const HEADER = /^\[([^[\]]+)\]\s*(?:#.*)?$/;

/** A key and its value. */
const PAIR = /^([^=#"']*(?:"[^"]*"[^=#"']*|'[^']*'[^=#"']*)*)=(.*)$/;

/**
 * A table's name or a key, as its dotted parts: `mcp_servers . "loopback"` is `mcp_servers`, `loopback`.
 *
 * @param {string} key
 * @returns {ReadonlyArray<string>}
 */
const partsOf = (key) =>
	(key.match(/"[^"]*"|'[^']*'|[^.\s"']+/g) ?? []).map((part) =>
		part.replaceAll(/^["']|["']$/g, ""),
	);

/**
 * @param {string} config The text of a config.toml.
 * @returns {OwnServer | undefined}
 */
export const ownServer = (config) => {
	/** @type {ReadonlyArray<string>} */
	let table = [];
	let found = false;
	/** @type {string | undefined} */
	let url;
	/** @type {number | undefined} */
	let seconds;

	for (const raw of config.split("\n")) {
		const line = raw.trim();
		const header = HEADER.exec(line);
		const pair = PAIR.exec(line);

		if (header !== null) {
			table = partsOf(header[1] ?? "");
		}

		const path = header === null && pair !== null ? [...table, ...partsOf(pair[1] ?? "")] : table;

		if (path[0] === "mcp_servers" && path[1] === "loopback") {
			found = true;

			// The rest of the path and the value, so an inline table reads as its keys do.
			const text = `${path.slice(2).join(".")} = ${pair?.[2] ?? ""}`;
			url ??= /(?:^|[\s{,=])url\s*=\s*["']([^"']*)["']/.exec(text)?.[1];
			const time = /(?:^|[\s{,=])tool_timeout_sec\s*=\s*([\d_.]+)/.exec(text)?.[1];
			seconds ??= time === undefined ? undefined : Number(time.replaceAll("_", ""));
		}
	}

	return found ? { url, seconds } : undefined;
};
