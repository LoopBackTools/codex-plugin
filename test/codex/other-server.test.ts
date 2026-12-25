import { afterEach, describe, expect, it, vi } from "vitest";
import { startApproval } from "./app-server.ts";
import type { Approval, Held } from "./app-server.ts";

/** An approval in a real Codex, where the project's own settings name a server loopback, and where none do. */

let approval: Approval | undefined;

afterEach(async () => {
	await approval?.close();
	approval = undefined;
});

const until = (check: () => void) => vi.waitFor(check, { timeout: 60_000, interval: 50 });

const ended = () => until(() => expect(approval?.seen).toContain("turn ended"));

describe("an approval in a real Codex", { timeout: 120_000 }, () => {
	it("isn't a project's own server's to give", async () => {
		const other: Array<Held> = [];
		approval = await startApproval(other);
		await until(() => expect(other).toHaveLength(1));
		other[0]?.inbox("allow");
		await ended();

		expect(approval.ran()).toBe(false);
		expect(approval.held).toEqual([]);
		expect(approval.requests[1]).toContain("Loopback isn't asked in this project");
	});

	// Or the case above would pass where nothing ever runs.
	it("is the person's to give, in a project that names none", async () => {
		approval = await startApproval();
		await until(() => expect(approval?.held).toHaveLength(1));
		approval.held[0]?.inbox("allow");
		await ended();

		expect(approval.ran()).toBe(true);
	});
});
