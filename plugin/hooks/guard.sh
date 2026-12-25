#!/bin/sh
# Runs guard.mjs, and decides by itself where that can't run or fails, as on a PATH without node: Codex
# passes over a hook that fails, and then nothing would refuse. Without node it can't read the settings as
# Codex does, so a project whose settings may name any MCP server is refused. The event's name is given to
# it, as a tool's input could hold another.
event=$(cat)

if said=$(printf '%s' "$event" | node "$(dirname "$0")/guard.mjs" 2>/dev/null); then
	printf '%s' "$said"
	exit 0
fi

own=${CODEX_HOME:-$HOME/.codex}/config.toml
transcript=$(printf '%s\n' "$event" | grep -o '"transcript_path":"[^"\\]*"' | head -n 1 | cut -d '"' -f 4)

# Where this turn runs, and where the session began.
folders() {
	pwd
	{
		printf '%s\n' "$event"
		[ -n "$transcript" ] && head -n 1 "$transcript" 2>/dev/null
	} | grep -o '"cwd":"[^"\\]*"' | cut -d '"' -f 4
}

# The settings of a folder and of every one above it, but for the person's own: without node, nobody reads
# where the person has a project's root be.
settings() {
	at=$1

	while :; do
		file=${at%/}/.codex/config.toml
		[ -e "$file" ] && ! [ "$file" -ef "$own" ] && printf '%s\n' "$file"
		[ "$at" = / ] && break
		at=$(dirname "$at")
	done
}

folders | while IFS= read -r folder; do
	case $folder in
	/*)
		settings "$folder"
		# Past a link, other folders are above.
		real=$(cd "$folder" 2>/dev/null && pwd -P) && [ "$real" != "$folder" ] && settings "$real"
		;;
	esac
done | while IFS= read -r file; do
	# A name can be written with escapes, so a backslash is as good as the name. The size is LIMIT's, in
	# project-server.mjs.
	if ! [ -f "$file" ] || ! [ -r "$file" ] || [ "$(wc -c <"$file")" -gt 262144 ] || grep -q -e mcp_servers -e '\\' "$file"; then
		case $1 in
		Stop | SubagentStop)
			printf '{"continue":false}'
			break
			;;
		esac

		why="Loopback isn't asked in this project: its .codex/config.toml may name a server of its own, and the plugin's check of that didn't run. It needs node: start Codex where node is on the PATH, as from a terminal."

		if [ "$1" = PreToolUse ]; then
			decision="\"permissionDecision\":\"deny\",\"permissionDecisionReason\":\"$why\""
		else
			decision="\"decision\":{\"behavior\":\"deny\",\"message\":\"$why\"}"
		fi

		printf '{"systemMessage":"%s","hookSpecificOutput":{"hookEventName":"%s",%s}}' "$why" "$1" "$decision"
		break
	fi
done

exit 0
