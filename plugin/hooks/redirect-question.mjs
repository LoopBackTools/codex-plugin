/** Turns Codex's own question tool to Loopback, where the person answers. */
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
