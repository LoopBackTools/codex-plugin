import { spawn } from "node:child_process";
import { once } from "node:events";
import { existsSync, mkdtempSync, realpathSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it } from "vitest";
import { removeHome } from "./rig.ts";

/** A helper that outlives its test fails the run, and is ended. */

const home = () => realpathSync(mkdtempSync(join(tmpdir(), "loopback-codex-")));

it("refuses a home something still runs from, and ends it", { timeout: 15_000 }, async () => {
	const root = home();

	const helper = spawn(
		process.execPath,
		["-e", "setInterval(() => {}, 1000)", join(root, "helper")],
		{
			detached: true,
			stdio: "ignore",
		},
	);

	const ended = once(helper, "exit");
	await once(helper, "spawn");

	await expect(removeHome(root)).rejects.toThrow("Still running after the test");
	expect(await ended).toEqual([null, "SIGKILL"]);
	expect(existsSync(root)).toBe(false);
});

it("waits for what ends by itself, and deletes the home", async () => {
	const root = home();

	const brief = spawn(process.execPath, ["-e", "setTimeout(() => {}, 500)", join(root, "brief")], {
		stdio: "ignore",
	});

	await once(brief, "spawn");
	await removeHome(root);
	expect(existsSync(root)).toBe(false);
});
