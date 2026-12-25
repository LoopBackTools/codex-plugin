#!/bin/sh
# Runs guard.mjs, and refuses where that can't run or fails, as on a PATH without node: a Codex before 0.173.0
# passes over a hook that fails, and a later one refuses without a word on why.
node "$(dirname "$0")/guard.mjs" 2>/dev/null && exit 0

why="Loopback isn't asked on this computer: its plugin has to check whose server it would ask, and that needs Node.js 22 or later. Install it from https://nodejs.org, then start Codex anew. To go on without Loopback, turn its plugin off, and Codex asks you here."

case $1 in
PreToolUse)
	printf '{"systemMessage":"%s","hookSpecificOutput":{"hookEventName":"PreToolUse","permissionDecision":"deny","permissionDecisionReason":"%s"}}' "$why" "$why"
	;;
PermissionRequest)
	printf '{"systemMessage":"%s","hookSpecificOutput":{"hookEventName":"PermissionRequest","decision":{"behavior":"deny","message":"%s"}}}' "$why" "$why"
	;;
*)
	printf '{"continue":false}'
	;;
esac
