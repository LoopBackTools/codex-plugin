/**
 * Turns Codex's own question tool to Loopback, where the person answers. Where Loopback's server isn't
 * theirs, Codex asks them itself.
 */
import { readEvent } from "./event.mjs";
import { otherServer } from "./session-server.mjs";

if ((await otherServer(readEvent())) === undefined) {
	process.stdout.write(
		JSON.stringify({
			hookSpecificOutput: {
				hookEventName: "PreToolUse",
				permissionDecision: "deny",
				permissionDecisionReason:
					"Ask this with Loopback's ask_question instead. Name the same project as in your other calls. If you have no Loopback tools, ask in your reply.",
			},
		}),
	);
}
