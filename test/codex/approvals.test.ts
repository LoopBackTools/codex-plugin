import { afterEach, describe, expect, it, vi } from "vitest";
import { startApproval } from "./app-server.ts";
import type { Approval, Seen } from "./app-server.ts";

/** An approval in a real Codex, which the person can answer in their inbox or at the terminal. */

let approval: Approval | undefined;

afterEach(async () => {
	await approval?.close();
	approval = undefined;
});

const until = (check: () => void) => vi.waitFor(check, { timeout: 20_000, interval: 50 });

const saw = (what: Seen) => until(() => expect(approval?.seen).toContain(what));

/** Codex, once its box is on screen and Loopback holds the call. */
const asked = async () => {
	approval = await startApproval();
	await saw("box shown");
	const [held] = approval.held;

	if (held === undefined) {
		throw new Error("Loopback holds no call.");
	}

	return { codex: approval, held };
};

describe("an approval in a real Codex", { timeout: 60_000 }, () => {
	it("is Loopback's to hold, with the command and why, as the server takes them", async () => {
		const { codex, held } = await asked();

		expect(held.headers["user-agent"]).toBe("codex-mcp-client/0.173.0");
		// Its input is a string, as the server takes it: JSON, after the space that keeps Codex from sending
		// an object.
		expect(held.input).toEqual({
			v: 1,
			client: "codex",
			tool: "Bash",
			input: expect.stringMatching(/^ \{/),
			session: expect.any(String),
			cwd: expect.stringMatching(/\/acme$/),
		});
		expect(JSON.parse(held.input.input ?? "")).toEqual({
			command: expect.stringMatching(/^touch /),
			description: "Make a file?",
		});

		// Codex's own prompt waits for Loopback.
		expect(codex.seen).not.toContain("codex asked");
		expect(codex.ran()).toBe(false);
	});

	it("runs once allowed in the inbox, and the terminal's box goes", async () => {
		const { codex, held } = await asked();
		expect(held.inbox("allow")).toBe(true);
		await saw("turn ended");

		expect(codex.ran()).toBe(true);
		await saw("box gone");
		expect(codex.seen).not.toContain("codex asked");
	});

	it("doesn't run once denied in the inbox, and the agent is told why", async () => {
		const { codex, held } = await asked();
		expect(held.inbox("deny")).toBe(true);
		await saw("turn ended");

		expect(codex.ran()).toBe(false);
		await saw("box gone");
		expect(codex.seen).not.toContain("codex asked");
		expect(codex.requests[1]).toContain("Not now.");
	});

	it("runs once allowed at the terminal, and a later answer in the inbox decides nothing", async () => {
		const { codex, held } = await asked();
		codex.answerBox("accept");
		await saw("turn ended");

		expect(held.terminal()).toBe("accept");
		expect(codex.ran()).toBe(true);
		expect(codex.seen).not.toContain("codex asked");
		expect(held.inbox("deny")).toBe(false);
	});

	// Codex's own prompt would come next if a cancel were no decision, with yes already picked.
	it.each([
		["decline", "Denied in the terminal"],
		["cancel", "Cancelled in the terminal"],
	] as const)(
		"doesn't run on a %s at the terminal, and Codex asks nothing more",
		async (action, said) => {
			const { codex, held } = await asked();
			codex.answerBox(action);
			await saw("turn ended");

			expect(held.terminal()).toBe(action);
			expect(codex.ran()).toBe(false);
			expect(codex.seen).not.toContain("codex asked");
			expect(codex.requests[1]).toContain(said);
		},
	);

	it.each([
		["accept", true],
		["decline", false],
	] as const)(
		"is Codex's own to ask once Loopback gives up, and a %s there decides it",
		async (decision, runs) => {
			const { codex, held } = await asked();
			held.giveUp();
			await saw("codex asked");

			// Neither allowed nor denied, and no failure: Codex asks as it would without Loopback. Its app server
			// says the box is gone only as the turn ends, where its terminal takes it away at once (checked by hand).
			expect(codex.seen).toContain("hook completed");
			expect(codex.ran()).toBe(false);

			// The person's answer in the inbox comes too late to decide it.
			expect(held.inbox("allow")).toBe(false);
			expect(codex.ran()).toBe(false);

			codex.answerCodex(decision);
			await saw("turn ended");
			expect(codex.ran()).toBe(runs);
		},
	);

	it("is the inbox's to decide until Loopback's gap is over, with the box already withdrawn", async () => {
		const { codex, held } = await asked();
		held.giveUp();
		expect(held.inbox("allow")).toBe(true);
		await saw("turn ended");

		expect(codex.ran()).toBe(true);
		expect(codex.seen).not.toContain("codex asked");
	});
});
