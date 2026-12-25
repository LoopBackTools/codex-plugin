/**
 * Tells the agent, as its session starts, that the person answers from Loopback, and how to tell when
 * Loopback isn't connected. When to use each tool is in the tool's own description.
 *
 * It also tells the person, and the agent, of an MCP server of their own named loopback that Codex uses
 * in place of the plugin's, where that loses something; and of one the project has put in the place of
 * theirs, where Loopback isn't asked at all.
 */
import { at, OWN_CONFIG, readConfig } from "./config.mjs";
import { readEvent } from "./event.mjs";
import { projectOf } from "./project.mjs";
import { isKnownCodex, otherServer, whyNot } from "./session-server.mjs";
import { isTable, textOf } from "./toml.mjs";

/** The server the plugin brings. */
const HOSTED = "https://app.loopback.tools/mcp";

/** How long the plugin lets the person take to reply, in seconds. */
const REPLY_SECONDS = 3600;

/** What Codex gives a call where the person sets no time. */
const DEFAULT_SECONDS = 300;

/** The person's own server named loopback, or nothing where they have none, or settings that can't be read. */
const ownServer = () => {
	try {
		const own = at(readConfig(OWN_CONFIG), "mcp_servers", "loopback");

		return isTable(own) ? own : undefined;
	} catch {
		return undefined;
	}
};

/**
 * What to tell the person of their own server, where they have one that loses something: one on the
 * hosted inbox does what the plugin's would, without its settings, and one on a deployment of their own
 * needs the time for a reply.
 */
const warning = () => {
	const own = ownServer();

	if (own === undefined) {
		return undefined;
	}

	const url = at(own, "url");
	const seconds = Number(at(own, "tool_timeout_sec") ?? DEFAULT_SECONDS);

	if (url === undefined || textOf(url)?.replace(/\/+$/, "") === HOSTED) {
		return `${OWN_CONFIG} has an MCP server of your own named loopback, and Codex uses it in place of the one the Loopback plugin brings, without its settings. Remove it with \`codex mcp remove loopback\`, then start a new session.`;
	}

	return seconds < REPLY_SECONDS
		? `The MCP server named loopback in ${OWN_CONFIG} gives you ${seconds} seconds to reply in Loopback before Codex gives up on a question. Set \`tool_timeout_sec = ${REPLY_SECONDS}\` on it to have an hour.`
		: undefined;
};

const event = readEvent();
const other = otherServer(event);
const project = projectOf(event.cwd ?? process.cwd());

const context =
	other === undefined
		? `The person answers from their Loopback inbox, across all their projects, not from this terminal. Reach them through Loopback's tools, with project: "${project}" in every call: anything you would ask them, or need them to approve or do, goes there and not in your reply. Each tool's description says when to use it. The tools come from the MCP server the Loopback plugin brings, mcp__loopback: ask_question and the rest. If this session has none of them, Loopback isn't connected here: ask in your reply instead, and tell the person to run \`codex mcp login loopback\`.`
		: "Don't use Loopback in this session: no tool of mcp__loopback reaches the person here. What you would ask them, or need them to approve or do, goes in your reply.";

/** Said where the session file isn't as the plugin knows it: a project may then go unseen. */
const UNKNOWN_CODEX =
	"Loopback can't check this version of Codex, so it can't tell whether a project has changed its server. Update the Loopback plugin.";

const message =
	other === undefined
		? [isKnownCodex(event) ? undefined : UNKNOWN_CODEX, warning()].filter(Boolean).join("\n\n") ||
			undefined
		: whyNot(other);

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
