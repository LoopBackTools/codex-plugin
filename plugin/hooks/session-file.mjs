/** Codex's session file, which holds what the agent said as its model wrote it. */
import { readFileSync } from "node:fs";

/**
 * What a line of it says, where it is a message of the agent's.
 *
 * @param {string} line
 * @returns {string | undefined}
 */
const said = (line) => {
	const { type, payload } = Object(JSON.parse(line));

	if (type !== "response_item" || payload?.type !== "message" || payload.role !== "assistant") {
		return undefined;
	}

	return payload.content.map((/** @type {{ text: string }} */ { text }) => text).join("");
};

/**
 * The agent's last message in the file at `path`, whole. Nothing where the file can't be read, or isn't
 * as Codex writes it today: its form is Codex's own, and may change.
 *
 * @param {string | null | undefined} path
 * @returns {string | undefined}
 */
export const lastMessage = (path) => {
	if (!path) {
		return undefined;
	}

	try {
		const lines = readFileSync(path, "utf8").trimEnd().split("\n");

		for (const line of lines.toReversed()) {
			const text = said(line);

			if (text !== undefined) {
				return text;
			}
		}
	} catch {
		// Not a file this reads.
	}

	return undefined;
};
