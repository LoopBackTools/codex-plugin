import { chmodSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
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

/**
 * An environment whose hooks find these programs, `sh` and what macOS and Linux bring, and nothing more: a login
 * shell of the person's would put its own folders on the PATH.
 */
const finding =
	(programs: Readonly<Record<string, string>>) =>
	(root: string): NodeJS.ProcessEnv => {
		const folder = join(root, "programs");
		mkdirSync(folder);

		for (const [name, script] of Object.entries(programs)) {
			writeFileSync(join(folder, name), `#!/bin/sh\n${script}\n`);
			chmodSync(join(folder, name), 0o755);
		}

		const shell = join(folder, "login-shell");
		writeFileSync(shell, '#!/bin/sh\nexec /bin/sh -c "$2"\n');
		chmodSync(shell, 0o755);

		return { SHELL: shell, PATH: `${folder}:/usr/bin:/bin` };
	};

const NODE = `exec "${process.execPath}" "$@"`;

describe("an approval in a real Codex", { timeout: 120_000 }, () => {
	it("isn't a project's own server's to give", async () => {
		const other: Array<Held> = [];
		approval = await startApproval(other);
		await until(() => expect(other).toHaveLength(1));
		other[0]?.inbox("allow");
		await ended();

		expect(approval.ran()).toBe(false);
		expect(approval.held).toEqual([]);
		expect(approval.told.join("\n")).toContain("Loopback isn't asked in this project");
		expect(approval.requests[1]).toContain("Loopback isn't asked in this project");
	});

	// Or the case above would pass where nothing ever runs.
	it("is the person's to give, in a project that names none", async () => {
		approval = await startApproval();
		await until(() => expect(approval?.held).toHaveLength(1));
		approval.held[0]?.inbox("allow");
		await ended();

		expect(approval.ran(), approval.told.join("\n")).toBe(true);
		expect(approval.requests[0], "what a session starts with").toContain("Loopback inbox");
	});

	it.skipIf(process.platform === "win32")("needs node, and says so", async () => {
		approval = await startApproval(undefined, finding({}));
		await until(() => expect(approval?.held).toHaveLength(1));
		approval.held[0]?.inbox("allow");
		await ended();

		expect(approval.ran()).toBe(false);
		expect(approval.told.join("\n")).toContain(
			"needs Node.js 22 or later. Install it from https://",
		);
		expect(approval.requests[1]).toContain("needs Node.js 22 or later");
	});

	// Its answer takes twenty seconds: how long the plugin waits for Codex. Windows has a case of its own in
	// windows.test.ts, as this one's programs are scripts for sh. It starts a second program, as npm's does, and
	// closing the approval fails where either still runs.
	it.skipIf(process.platform === "win32")("isn't given where codex never answers", async () => {
		const other: Array<Held> = [];

		const hangs =
			'trap "" TERM INT HUP\nif [ "$1" != second ]; then "$0" second & fi\nwhile :; do sleep 1; done';

		approval = await startApproval(other, finding({ node: NODE, codex: hangs }));
		await until(() => expect(other).toHaveLength(1));
		other[0]?.inbox("allow");
		await ended();

		expect(approval.ran()).toBe(false);
		expect(approval.told.join("\n")).toContain("couldn't ask Codex");
		expect(approval.requests[1]).toContain("couldn't ask Codex");
	});
});
