import { describe, expect, it } from "vitest";
import { planTurn } from "./app-server.ts";

/** A turn's end in a real Codex's plan mode, where Codex takes the plan out of what it gives a hook. */

const SENT_BACK = "You ended your turn asking the person something";

describe("in a real Codex's plan mode", { timeout: 60_000 }, () => {
	it.each([
		[
			"a plan followed by a question",
			"Here it is.\n\n<proposed_plan>\n# Plan\n</proposed_plan>\n\nShall I go ahead?",
		],
		[
			"a question followed by a plan",
			"Shall I go ahead?\n\n<proposed_plan>\n# Plan\n</proposed_plan>",
		],
		["a plan alone", "<proposed_plan>\n# Plan\n</proposed_plan>"],
	])("%s is Codex's to put to the person", async (_, say) => {
		expect(await planTurn(say)).toHaveLength(1);
	});

	it("a question with no plan is sent back", async () => {
		const requests = await planTurn("The port is taken.\n\nShould I use another?");
		expect(requests).toHaveLength(2);
		expect(requests[1]).toContain(SENT_BACK);
	});
});
