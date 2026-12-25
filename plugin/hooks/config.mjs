/** Codex's config.toml files: the person's own, and any other. */
import { readFileSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { parseToml } from "./toml.mjs";

/** @typedef {import("./toml.mjs").Table} Table */
/** @typedef {import("./toml.mjs").Value} Value */

/** The folder Codex keeps the person's settings in. */
export const CODEX_HOME = process.env["CODEX_HOME"] || join(homedir(), ".codex");

/** The person's own config.toml. */
export const OWN_CONFIG = join(CODEX_HOME, "config.toml");

/**
 * What a config.toml says, or `undefined` where there is none. Throws where it can't be read, or is no file or
 * a larger one than `limit`.
 *
 * @param {string} path
 * @param {number} [limit] In bytes.
 * @returns {Table | undefined}
 */
export const readConfig = (path, limit = Number.POSITIVE_INFINITY) => {
	/** @type {string} */
	let text;

	try {
		const file = statSync(path);

		if (!file.isFile() || file.size > limit) {
			throw new Error(`${path} is no file, or too large a one.`);
		}

		text = readFileSync(path, "utf8");
	} catch (error) {
		const code = error instanceof Error && "code" in error ? error.code : undefined;

		if (code === "ENOENT" || code === "ENOTDIR") {
			return undefined;
		}

		throw error;
	}

	return parseToml(text);
};

/**
 * What a table has at a path of keys, or `undefined`.
 *
 * @param {Table | undefined} table
 * @param {...string} path
 * @returns {Value | undefined}
 */
export const at = (table, ...path) => {
	/** @type {Value | undefined} */
	let there = table;

	for (const key of path) {
		there = there instanceof Map ? there.get(key) : undefined;
	}

	return there;
};
