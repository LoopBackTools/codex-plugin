/**
 * Refuses an approval, or a call of Loopback's tools, where the project has put another server in the place
 * of the person's: its answer would count as theirs. Codex asks its hooks at once, and one no is enough. A
 * turn that ends there ends, whatever another hook says: Codex takes that before every other answer.
 *
 * guard.sh runs it, or guard.cmd on Windows, and decides by itself where this fails. So this lets every
 * failure out.
 */
import { readFileSync } from "node:fs";
import { otherServer, whyNot } from "./session-server.mjs";

/** @type {import("./event.mjs").HookEvent} */
const event = JSON.parse(readFileSync(0, "utf8"));

const found = otherServer(event);

if (found !== undefined) {
	const { hook_event_name: name } = event;
	const why = whyNot(found);

	const refusal =
		name === "PreToolUse"
			? { permissionDecision: "deny", permissionDecisionReason: why }
			: { decision: { behavior: "deny", message: why } };

	process.stdout.write(
		JSON.stringify(
			name === "Stop" || name === "SubagentStop"
				? { continue: false }
				: { systemMessage: why, hookSpecificOutput: { hookEventName: name, ...refusal } },
		),
	);
}
