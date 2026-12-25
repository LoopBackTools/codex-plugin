/**
 * Sends back, once, a turn that ends by asking the person in the conversation, so the agent asks it
 * through Loopback. A turn with a plan in it is left alone: Codex puts the plan to the person itself. So is
 * every turn where Loopback's server isn't the person's.
 */
import { asks } from "./asking.mjs";
import { readEvent } from "./event.mjs";
import { lastMessage } from "./session-file.mjs";
import { otherServer } from "./session-server.mjs";

const event = readEvent();

const {
	stop_hook_active: sentBack,
	last_assistant_message: message,
	transcript_path: path,
} = event;

/**
 * Whether the message is all the agent said. In plan mode Codex takes the plan out of it, and only its
 * session file has the plan. A file that says otherwise, or can't be read, may hold a plan.
 */
const isWhole = () => lastMessage(path) === message;

/**
 * @param {string} text
 * @returns {boolean} Whether a plan is put forward: the tag opens a line, as Codex has the model write it.
 */
const plans = (text) => /^\s*<proposed_plan>/m.test(text);

// Only a turn Codex says wasn't sent back is, so it can't go round.
if (
	sentBack === false &&
	message &&
	!plans(message) &&
	asks(message) &&
	isWhole() &&
	(await otherServer(event)) === undefined
) {
	process.stdout.write(
		JSON.stringify({
			decision: "block",
			reason:
				"You ended your turn asking the person something in this conversation, but they answer from their Loopback inbox, not this terminal. Put that question to them with Loopback's ask_question tool, with any choices you offered as its options, or use its request_review tool if you are asking them to look at something, or its request_action tool if you need them to do something. Name the same project as in your other calls. If you have no Loopback tools, end your turn with the question as it was.",
		}),
	);
}
