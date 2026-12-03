import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { agentTools } from "../../scripts/agent-tools.ts";
import { makeRig, UNLISTED } from "./rig.ts";
import type { Rig } from "./rig.ts";

/** The plugin in a real Codex, run without a screen: what its agent is told, offered and refused. */

let rig: Rig;

beforeAll(async () => {
	rig = await makeRig();
}, 60_000);

afterAll(() => rig.close());

/** A tool the model is offered: one, or a server's, in a namespace. */
interface OfferedTool {
	readonly name?: string;
	readonly tools?: ReadonlyArray<{ readonly name: string }>;
}

/** The tools of Loopback's a request offers the model. */
const offered = (request: string | undefined) => {
	// SAFETY: Codex's request to its model is JSON with a list of tools.
	// oxlint-disable-next-line typescript/no-unsafe-type-assertion -- what Codex sends, read as this shape; checking it would add a refusal.
	const { tools = [] } = JSON.parse(request ?? "{}") as { tools?: ReadonlyArray<OfferedTool> };

	return tools.find(({ name }) => name === "mcp__loopback")?.tools?.map(({ name }) => name) ?? [];
};

const asking = { project: "acme", questions: [] };

const askInLoopback = { call: "ask_question", namespace: "mcp__loopback", input: asking } as const;

describe("in a real Codex", { timeout: 60_000 }, () => {
	it("the agent is told the person answers from Loopback, and has its tools", async () => {
		const { status, requests } = await rig.run([{ say: "Done." }]);
		expect(status).toBe(0);
		expect(requests).toHaveLength(1);
		expect(requests[0]).toContain("The person answers from their Loopback inbox");
		expect(requests[0]).toContain(String.raw`project: \"acme\"`);
		expect(offered(requests[0])).toEqual(expect.arrayContaining([...agentTools()]));
	});

	it("a tool of Loopback's the plugin lists runs without asking", async () => {
		const { calls } = await rig.run([askInLoopback]);
		expect(calls).toEqual([{ tool: "ask_question", input: asking }]);
	});

	it("one it doesn't list is asked about in Loopback, and doesn't run undecided", async () => {
		const { calls, requests } = await rig.run([
			{ call: UNLISTED, namespace: "mcp__loopback", input: {} },
		]);

		expect(requests).toHaveLength(2);
		expect(calls.map(({ tool }) => tool)).toEqual(["ask_permission"]);
	});

	it("Codex's own question is turned to Loopback", async () => {
		const { requests } = await rig.run([
			{
				call: "request_user_input",
				input: { questions: [{ id: "port", header: "Port", question: "Which?", options: [] }] },
			},
		]);

		expect(requests).toHaveLength(2);
		expect(requests[1]).toContain("Ask this with Loopback's ask_question instead.");
	});

	it("a turn that ends with a question is sent back once, and only once", async () => {
		const { status, requests } = await rig.run([
			{ say: "Should I push?" },
			{ say: "Should I really push?" },
			{ say: "Should I push or not?" },
		]);

		expect(status).toBe(0);
		expect(requests).toHaveLength(2);
		expect(requests[1]).toContain("You ended your turn asking the person something");
	});

	it("Loopback is told of a turn's end, and the person sees no failure of it", async () => {
		const { status, output, ends } = await rig.run([{ say: "Done." }]);
		expect(status).toBe(0);
		expect(ends).toEqual([{ v: 1, client: "codex", event: "turn", session: expect.any(String) }]);
		expect(output).not.toMatch(/hook.*fail/i);
	});

	it("a turn that is sent back is told of each time it ends, in the one session", async () => {
		const { ends } = await rig.run([{ say: "Should I push?" }, { say: "Done." }]);
		expect(ends).toHaveLength(2);
		expect(ends[0]?.["session"]).toBe(ends[1]?.["session"]);
	});

	it("a turn sent back can ask in Loopback and then end", async () => {
		const { requests, calls } = await rig.run([
			{ say: "Should I push?" },
			askInLoopback,
			{ say: "Pushed." },
		]);

		expect(requests).toHaveLength(3);
		expect(calls.map(({ tool }) => tool)).toEqual(["ask_question"]);
	});

	it("a turn with a plan in it ends as it is", async () => {
		const { requests } = await rig.run([
			{ say: "<proposed_plan>\nMove the port.\n</proposed_plan>\n\nShall I start?" },
		]);

		expect(requests).toHaveLength(1);
	});

	// Port 9 answers nothing. Codex connecting to it, and not to the plugin's, is the server of the
	// person's own standing in for the plugin's.
	it("a server of the person's own named loopback stands in for the plugin's, and the agent is told", async () => {
		const { requests } = await rig.run(
			[{ say: "Done." }],
			'[mcp_servers.loopback]\nurl = "http://127.0.0.1:9/mcp"\n',
		);

		expect(offered(requests[0])).toEqual([]);
		expect(requests[0]).toContain("tool_timeout_sec = 3600");
	});
});
