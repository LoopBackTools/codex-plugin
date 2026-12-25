import { spawn, spawnSync } from "node:child_process";
import { once } from "node:events";
import {
	cpSync,
	mkdirSync,
	mkdtempSync,
	readFileSync,
	realpathSync,
	rmSync,
	writeFileSync,
} from "node:fs";
import { createServer } from "node:http";
import type { IncomingMessage, Server, ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import { text as bodyOf } from "node:stream/consumers";
import { setTimeout as sleep } from "node:timers/promises";
import { agentTools } from "../../scripts/agent-tools.ts";

/**
 * A real Codex, at the version package.json names, with the plugin installed as a person installs it:
 * from its marketplace, into a home of its own that is deleted after. Its model and its Loopback are
 * servers on this machine, so nothing leaves it and no account is used. The plugin is a copy whose only
 * change is the address of its MCP server.
 */

const repository = join(import.meta.dirname, "..", "..");

/** Another Codex than package.json's, by the path of its launcher: CI runs the cases of one before `onFailure`. */
const launcher =
	process.env["LOOPBACK_TEST_CODEX"] ??
	join(repository, "node_modules", "@openai", "codex", "bin", "codex.js");

/** The folder npm put that Codex's `codex` in, which the plugin's hooks find it by. */
const programs = join(launcher, "..", "..", "..", "..", ".bin");

/** Codex with these arguments. By its launcher, as Windows starts no shell script. */
export const codex = (...args: ReadonlyArray<string>): readonly [string, ReadonlyArray<string>] => [
	process.execPath,
	[launcher, ...args],
];

const isWindows = process.platform === "win32";

/** A JSON value, as Codex sends one. */
export type Json = string | number | boolean | null | ReadonlyArray<Json> | JsonObject;

/** A JSON object: its fields, each a JSON value. */
export type JsonObject = { readonly [key: string]: Json | undefined };

/** What the model answers one request with: words, which end its turn, or a call of a tool. */
export type Step =
	| { readonly say: string }
	| { readonly call: string; readonly namespace?: string; readonly input: JsonObject };

/** A tool of Loopback's that the plugin doesn't list as one to run without asking. */
export const UNLISTED = "unlisted";

/** The tool a turn's end is told with, which answers `{}`. Any other words fail the hook. */
export const TURN_ENDED = "terminal_answered";

/** A call Loopback was given, and who gave it. */
export interface LoopbackCall {
	readonly tool: string;
	readonly input: JsonObject;
}

/** What a run of Codex did. */
export interface Run {
	readonly status: number | null;
	readonly output: string;
	/** Every request the model was sent, as Codex wrote it, in order. */
	readonly requests: ReadonlyArray<string>;
	/** The agent's calls of Loopback's tools, and its approvals. */
	readonly calls: ReadonlyArray<LoopbackCall>;
	/** What Loopback was told of each turn's end. */
	readonly ends: ReadonlyArray<JsonObject>;
}

export const listen = async (server: Server) => {
	server.listen(0, "127.0.0.1");
	await once(server, "listening");

	// SAFETY: a server listening on a port, as this one is, has an address with that port.
	// oxlint-disable-next-line typescript/no-unsafe-type-assertion -- Node types a pipe's address too, which this never is.
	return (server.address() as AddressInfo).port;
};

export const json = (response: ServerResponse, body: JsonObject) => {
	response.writeHead(200, { "content-type": "application/json" });
	response.end(JSON.stringify(body));
};

/** A model that answers each request with the next of its steps, and then with a last word. */
export const model = (steps: ReadonlyArray<Step>, requests: Array<string>) => {
	let taken = 0;

	const answer = async (request: IncomingMessage, response: ServerResponse) => {
		const body = await bodyOf(request);

		if (request.url?.includes("/responses") !== true) {
			json(response, { object: "list", data: [], models: [] });

			return;
		}

		requests.push(body);
		const step = steps[taken] ?? { say: "Done." };
		taken += 1;

		const item: JsonObject =
			"say" in step
				? {
						type: "message",
						id: `msg_${taken}`,
						role: "assistant",
						content: [{ type: "output_text", text: step.say, annotations: [] }],
					}
				: {
						type: "function_call",
						id: `fc_${taken}`,
						call_id: `call_${taken}`,
						name: step.call,
						namespace: step.namespace,
						arguments: JSON.stringify(step.input),
					};

		response.writeHead(200, { "content-type": "text/event-stream" });

		const send = (type: string, data: JsonObject) =>
			response.write(`event: ${type}\ndata: ${JSON.stringify({ type, ...data })}\n\n`);

		send("response.created", { response: { id: `resp_${taken}` } });
		send("response.output_item.added", { output_index: 0, item });
		send("response.output_item.done", { output_index: 0, item });
		send("response.completed", {
			response: {
				id: `resp_${taken}`,
				output: [item],
				usage: { input_tokens: 1, output_tokens: 1, total_tokens: 2 },
			},
		});
		response.end();
	};

	return createServer((request, response) => void answer(request, response));
};

/** One message of MCP's, as this reads it. */
interface Message {
	readonly id?: number | string;
	readonly method?: string;
	readonly params?: {
		readonly protocolVersion?: string;
		readonly name?: string;
		readonly arguments?: JsonObject;
	};
}

/** Loopback's MCP server, with the agent's tools, which answers each call at once. */
const loopback = (calls: Array<LoopbackCall>, ends: Array<JsonObject>) => {
	const answer = async (request: IncomingMessage, response: ServerResponse) => {
		const body = await bodyOf(request);

		if (request.method !== "POST" || request.url !== "/mcp") {
			response.writeHead(request.url === "/mcp" ? 405 : 404);
			response.end();

			return;
		}

		// SAFETY: Codex's MCP client sends one JSON-RPC message.
		// oxlint-disable-next-line typescript/no-unsafe-type-assertion -- what Codex sends, read as this shape; checking it would add a refusal.
		const { id, method, params } = JSON.parse(body) as Message;

		if (id === undefined) {
			response.writeHead(202);
			response.end();

			return;
		}

		const result = (value: JsonObject) => json(response, { jsonrpc: "2.0", id, result: value });

		if (method === "initialize") {
			result({
				protocolVersion: params?.protocolVersion,
				capabilities: { tools: {} },
				serverInfo: { name: "loopback", version: "0" },
			});
		} else if (method === "tools/list") {
			result({
				// One tool .mcp.json doesn't list, which Codex must ask about.
				tools: [...agentTools(), TURN_ENDED, UNLISTED].map((name) => ({
					name,
					description: `Loopback's ${name}.`,
					inputSchema: { type: "object", additionalProperties: true },
				})),
			});
		} else if (method === "tools/call" && params?.name === TURN_ENDED) {
			ends.push(params.arguments ?? {});
			result({ content: [{ type: "text", text: "{}" }] });
		} else if (method === "tools/call") {
			calls.push({ tool: params?.name ?? "", input: params?.arguments ?? {} });
			result({ content: [{ type: "text", text: "They answered: yes." }] });
		} else {
			result({});
		}
	};

	return createServer((request, response) => void answer(request, response));
};

/** A Codex with the plugin in it. */
export interface Rig {
	/** Runs one prompt, the model answering with `steps`, and `config` added to the person's own. */
	readonly run: (steps: ReadonlyArray<Step>, config?: string) => Promise<Run>;
	/** The project's folder, which is its repository's. */
	readonly project: string;
	readonly close: () => Promise<void>;
}

/** Runs Codex in a home of its own, given nothing of the test's environment but its PATH. */
const spawnCodex = async (home: string, cwd: string, args: ReadonlyArray<string>) => {
	const child = spawn(...codex(...args), {
		cwd,
		env: closed(home),
		stdio: ["ignore", "pipe", "pipe"],
	});

	const ended = new Promise<number | null>((resolve) => {
		child.once("close", resolve);
	});

	const [out, error, status] = await Promise.all([
		bodyOf(child.stdout),
		bodyOf(child.stderr),
		ended,
	]);

	return { status, output: `${out}${error}` };
};

/** A Codex's home with the plugin in it, and the project it works in. */
export interface Installed {
	readonly root: string;
	readonly home: string;
	readonly project: string;
	readonly configPath: string;
	/** What installing wrote to config.toml. */
	readonly config: string;
	/** The environment Codex runs in. */
	readonly env: NodeJS.ProcessEnv;
}

/** What runs from a test's home: each process's id, and its command. Windows ends them with the test. */
const runningFrom = (root: string) => {
	if (isWindows) {
		return [];
	}

	const { error, stdout } = spawnSync("ps", ["-axo", "pid=,command="], {
		encoding: "utf8",
		// Past its limit Node cuts the list off, and what still runs could stand after the cut.
		maxBuffer: 64 * 1024 * 1024,
	});

	if (error !== undefined) {
		throw error;
	}

	return stdout
		.split("\n")
		.filter((line) => line.includes(`${root}/`))
		.map((line) => {
			const [, pid = "", command = ""] = /^\s*(\d+)\s+(.*)$/.exec(line) ?? [];

			return { pid: Number(pid), command };
		});
};

/** How long what Codex had just started, such as git, has to end by itself. */
const GRACE_MS = 5000;

/**
 * Deletes a test's home, and refuses one that something still runs from, ending it: a helper of Codex's
 * would outlive its test, and speak to others meanwhile.
 */
export const removeHome = async (root: string) => {
	const until = Date.now() + GRACE_MS;

	while (runningFrom(root).length > 0 && Date.now() < until) {
		// oxlint-disable-next-line no-await-in-loop -- one look after another, until nothing is left
		await sleep(100);
	}

	const left = runningFrom(root);

	for (const { pid } of left) {
		try {
			process.kill(pid, "SIGKILL");
		} catch {
			// It ended by itself since.
		}
	}

	rmSync(root, { recursive: true, force: true, maxRetries: 5 });

	if (left.length > 0) {
		throw new Error(
			`Still running after the test: ${left.map(({ command }) => command).join("; ")}`,
		);
	}
};

/** A proxy nothing answers at: what Codex, or the git it runs, asks of anywhere but this machine fails. */
const SHUT = "http://127.0.0.1:9";

/** What a program needs to start on Windows, and the folders it takes for the person's. */
const windows = (home: string): NodeJS.ProcessEnv => ({
	SystemRoot: process.env["SystemRoot"],
	ComSpec: process.env["ComSpec"],
	PATHEXT: process.env["PATHEXT"],
	USERPROFILE: home,
	APPDATA: home,
	LOCALAPPDATA: home,
	TEMP: home,
	TMP: home,
});

/** The environment Codex runs in: nothing of the test's own but its PATH, and no way out of this machine. */
const closed = (home: string): NodeJS.ProcessEnv => ({
	...(isWindows ? windows(home) : { TMPDIR: home }),
	PATH: [programs, process.env["PATH"]].join(delimiter),
	HOME: home,
	CODEX_HOME: join(home, ".codex"),
	HTTP_PROXY: SHUT,
	HTTPS_PROXY: SHUT,
	ALL_PROXY: SHUT,
	http_proxy: SHUT,
	https_proxy: SHUT,
	all_proxy: SHUT,
	NO_PROXY: "127.0.0.1,localhost",
	no_proxy: "127.0.0.1,localhost",
});

/** Codex's settings that report its use, look for updates, or leave a helper running: each off. */
const QUIET = [
	"check_for_update_on_startup = false",
	"[analytics]",
	"enabled = false",
	"[otel]",
	'exporter = "none"',
	'metrics_exporter = "none"',
	'trace_exporter = "none"',
	"[features]",
	"daemon_auto_start = false",
	"daemon_updates = false",
	"in_app_updates = false",
	"",
].join("\n");

/** Installs the plugin, its Loopback at `port`, into a new Codex, from a copy of its marketplace. */
export const install = async (port: number): Promise<Installed> => {
	const root = realpathSync(mkdtempSync(join(tmpdir(), "loopback-codex-")));
	const home = join(root, "home");
	const market = join(root, "market");
	const project = join(root, "acme");
	const configPath = join(home, ".codex", "config.toml");
	mkdirSync(join(home, ".codex"), { recursive: true });
	mkdirSync(project);

	cpSync(join(repository, ".agents"), join(market, ".agents"), { recursive: true });
	cpSync(join(repository, "plugin"), join(market, "plugin"), { recursive: true });
	const serversPath = join(market, "plugin", ".mcp.json");
	const servers = readFileSync(serversPath, "utf8");
	const local = servers.replace("https://app.loopback.tools/mcp", `http://127.0.0.1:${port}/mcp`);

	if (local === servers) {
		throw new Error("The plugin's MCP server isn't where this replaces it.");
	}

	writeFileSync(serversPath, local);

	const requireOk = async (args: ReadonlyArray<string>) => {
		const { status, output } = await spawnCodex(home, project, args);

		if (status !== 0) {
			throw new Error(`codex ${args.join(" ")} ended ${status}: ${output}`);
		}
	};

	writeFileSync(configPath, QUIET);
	await requireOk(["plugin", "marketplace", "add", market]);
	await requireOk(["plugin", "add", "loopback@loopback"]);

	return {
		root,
		home,
		project,
		configPath,
		config: readFileSync(configPath, "utf8"),
		env: closed(home),
	};
};

/** The config that has Codex ask the model at `port`. */
export const modelConfig = (port: number) => ({
	top: ['model = "fake-model"', 'model_provider = "fake"'],
	tables: [
		"[model_providers.fake]",
		'name = "fake"',
		`base_url = "http://127.0.0.1:${port}/v1"`,
		'wire_api = "responses"',
	],
});

/** Installs the plugin into a new Codex, with a Loopback that answers each call at once. */
export const makeRig = async (): Promise<Rig> => {
	const calls: Array<LoopbackCall> = [];
	const ends: Array<JsonObject> = [];
	const loopbackServer = loopback(calls, ends);

	const {
		root,
		home,
		project,
		configPath,
		config: installed,
	} = await install(await listen(loopbackServer));

	const run = async (steps: ReadonlyArray<Step>, config = ""): Promise<Run> => {
		calls.length = 0;
		ends.length = 0;
		const requests: Array<string> = [];
		const modelServer = model(steps, requests);
		const modelPort = await listen(modelServer);

		const asking = modelConfig(modelPort);

		writeFileSync(
			configPath,
			[...asking.top, 'sandbox_mode = "read-only"', installed, ...asking.tables, config, ""].join(
				"\n",
			),
		);

		// The hooks are this repository's own, and the home is thrown away.
		const ended = await spawnCodex(home, project, [
			"exec",
			"--skip-git-repo-check",
			"--config",
			"approval_policy=on-request",
			"--dangerously-bypass-hook-trust",
			"Start.",
		]);

		modelServer.close();
		modelServer.closeAllConnections();

		return { ...ended, requests, calls: [...calls], ends: [...ends] };
	};

	const close = async () => {
		loopbackServer.close();
		loopbackServer.closeAllConnections();
		await removeHome(root);
	};

	return { run, project, close };
};
