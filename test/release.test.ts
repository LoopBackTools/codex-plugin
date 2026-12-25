import { resolve } from "node:path";
import { checkReleases, readRelease } from "@loopbacktools/server/release";
import type { Pin } from "@loopbacktools/server/release";
import { describe, expect, it } from "vitest";

/**
 * The plugin's tests check it against the server line (`@loopbacktools/contract`, `server` and
 * `client`), installed from npm at the version package.json names exactly. The install is held to
 * the release that was published, file by file, and to its pin: the version, the commit published
 * and the sha256 of the release's manifest, as the release's notes print it. A version alone can't
 * say which bytes it is; the pin can. Moving to another release changes the three versions in
 * package.json and this pin together.
 */
export const SERVER_RELEASE: Pin = {
	version: "0.8.6",
	commit: "0f976718b84553eba3a198f703f9fd29cb419aa4",
	manifest: "4d3d62c4bb40fa08a3678452f8f80a4f5c3726845740b76a4a6965b63e8f8e78",
};

const root = resolve(import.meta.dirname, "..");

describe("the release the plugin is tested against", () => {
	// It reads every file of the install, which takes a slow machine more than five seconds.
	it("the install is the server's release, as pinned", { timeout: 60_000 }, async () => {
		expect(await checkReleases(root, [{ release: readRelease(), pin: SERVER_RELEASE }])).toEqual(
			[],
		);
	});
});
