/**
 * Tells the agent, as its session starts, that the person answers from Loopback, and how to tell when
 * Loopback isn't connected. When to use each tool is in the tool's own description.
 *
 * It also tells the person, and the agent, of an MCP server of their own named loopback that Codex uses
 * in place of the plugin's, where that loses something.
 */
import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { readEvent } from "./event.mjs";
import { ownServer } from "./own-server.mjs";
import { projectOf } from "./project.mjs";

/** The server the plugin brings. */
const HOSTED = "https://app.loopback.tools/mcp";

/** How long the plugin lets the person take to reply, in seconds. */
const REPLY_SECONDS = 3600;

/** What Codex gives a call where the person sets no time. */
const DEFAULT_SECONDS = 300;

const path = join(process.env["CODEX_HOME"] || join(homedir(), ".codex"), "config.toml");

/** The person's config.toml, or nothing where they have none. */
const config = () => {
	try {
		return readFileSync(path, "utf8");
	} catch {
		return "";
	}
};

/**
 * What to tell the person of their own server, where they have one that loses something: one on the
 * hosted inbox does what the plugin's would, without its settings, and one on a deployment of their own
 * needs the time for a reply.
 */
const warning = () => {
	const own = ownServer(config());

	if (own === undefined) {
		return undefined;
	}

	const { url, seconds = DEFAULT_SECONDS } = own;

	if (url === undefined || url.replace(/\/+$/, "") === HOSTED) {
		return `${path} has an MCP server of your own named loopback, and Codex uses it in place of the one the Loopback plugin brings, without its settings. Remove it with \`codex mcp remove loopback\`, then start a new session.`;
	}

	return seconds < REPLY_SECONDS
		? `The MCP server named loopback in ${path} gives you ${seconds} seconds to reply in Loopback before Codex gives up on a question. Set \`tool_timeout_sec = ${REPLY_SECONDS}\` on it to have an hour.`
		: undefined;
};

const project = projectOf(readEvent().cwd ?? process.cwd());

const context = `The person answers from their Loopback inbox, across all their projects, not from this terminal. Reach them through Loopback's tools, with project: "${project}" in every call: anything you would ask them, or need them to approve or do, goes there and not in your reply. Each tool's description says when to use it. The tools come from the MCP server the Loopback plugin brings, loopback: mcp__loopback__ask_question and the rest. If this session has none of them, Loopback isn't connected here: ask in your reply instead, and tell the person to run \`codex mcp login loopback\`.`;

const message = warning();

const additionalContext =
	message === undefined
		? context
		: `${context}\n\nThe person was told this as the session started: ${message}`;

process.stdout.write(
	JSON.stringify({
		systemMessage: message,
		hookSpecificOutput: { hookEventName: "SessionStart", additionalContext },
	}),
);
