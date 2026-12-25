/** The event a hook is run for, as Codex gives it: JSON on stdin. */
import { readFileSync } from "node:fs";

/**
 * @typedef {object} HookEvent
 * @property {string} [hook_event_name]
 * @property {string} [session_id]
 * @property {string} [source] What began a session, on `SessionStart`.
 * @property {string} [cwd]
 * @property {boolean} [stop_hook_active]
 * @property {string | null} [last_assistant_message]
 * @property {string | null} [transcript_path]
 */

/**
 * The event's fields, or none of them where it can't be read: a hook that fails shows the person an
 * error, so one with nothing to go on says nothing.
 *
 * @returns {HookEvent}
 */
export const readEvent = () => {
	try {
		// `JSON.parse` may give null, which Object turns into no fields.
		return Object(JSON.parse(readFileSync(0, "utf8")));
	} catch {
		return {};
	}
};
