import { spawn, spawnSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { appendFileSync, existsSync, mkdirSync } from "node:fs";
import { createServer } from "node:http";
import type { IncomingMessage, Server, ServerResponse } from "node:http";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { text as bodyOf } from "node:stream/consumers";
import { writeFileSync } from "node:fs";
import { codex, install, json, listen, model, modelConfig, removeHome, TURN_ENDED } from "./rig.ts";
import type { JsonObject, Step } from "./rig.ts";

/**
 * A real Codex driven by its app server, which shows a test each box a person at the terminal would be
 * shown, and takes the test's answer to it. Its Loopback holds each approval as revision 6 of the
 * contract says the server does, until the test answers it.
 */

/** What Codex did, in order, as a test reads it. */
export type Seen =
	| "asked loopback"
	| "box shown"
	| "box gone"
	| "codex asked"
	| `hook ${string}`
	| "turn ended";

/** What the plugin's hook sends with an approval. */
export interface HookInput {
	readonly v?: number;
	readonly client?: string;
	readonly tool?: string;
	readonly input?: string;
	readonly session?: string;
	readonly cwd?: string;
}

/** One approval Loopback holds. */
export interface Held {
	/** What the hook sent. */
	readonly input: HookInput;
	/** The headers it came with. */
	readonly headers: IncomingMessage["headers"];
	/** The box's words. */
	readonly message: string;
	/** What the terminal's box was answered with, once it was. */
	readonly terminal: () => string | undefined;
	/** The person answers in the inbox. Whether it decided the call. */
	readonly inbox: (behavior: "allow" | "deny") => boolean;
	/** The time is up: the box is withdrawn, and the call denied. */
	readonly timeUp: () => void;
}

/** What a call nobody answered in time is denied with. */
const NOBODY =
	"Nobody answered in Loopback in time, so this wasn't run. Make the same call again if it's still needed.";

const MESSAGE = "Codex asks to run a command. You can also answer in your Loopback inbox.";

/** Loopback's MCP server, holding each approval until it is answered. */
const holding = (seen: (what: Seen) => void, held: Array<Held>) => {
	const boxes = new Map<string, (action: string) => void>();

	const answer = async (request: IncomingMessage, response: ServerResponse) => {
		const body = await bodyOf(request);

		if (request.method !== "POST") {
			response.writeHead(405);
			response.end();

			return;
		}

		// SAFETY: Codex's MCP client sends one JSON-RPC message.
		// oxlint-disable-next-line typescript/no-unsafe-type-assertion -- what Codex sends, read as this shape; checking it would add a refusal.
		const { id, method, params, result } = JSON.parse(body) as {
			id?: number | string;
			method?: string;
			params?: { protocolVersion?: string; name?: string; arguments?: HookInput };
			result?: { action?: string };
		};

		if (id === undefined || method === undefined) {
			response.writeHead(202);
			response.end();

			if (id !== undefined) {
				boxes.get(String(id))?.(result?.action ?? "");
			}

			return;
		}

		const reply = (value: JsonObject) => json(response, { jsonrpc: "2.0", id, result: value });

		if (method === "initialize") {
			reply({
				protocolVersion: params?.protocolVersion,
				capabilities: { tools: {} },
				serverInfo: { name: "loopback", version: "0" },
			});
		} else if (method === "tools/list") {
			reply({
				tools: [
					{
						name: "ask_permission",
						description: "Loopback's ask_permission.",
						inputSchema: { type: "object", additionalProperties: true },
						_meta: { ui: { visibility: ["app"] } },
					},
				],
			});
		} else if (method === "tools/call" && params?.name === TURN_ENDED) {
			reply({ content: [{ type: "text", text: "{}" }] });
		} else if (method === "tools/call") {
			hold(id, params?.arguments ?? {}, request, response);
		} else {
			reply({});
		}
	};

	const hold = (
		id: number | string,
		input: HookInput,
		request: IncomingMessage,
		response: ServerResponse,
	) => {
		seen("asked loopback");
		response.writeHead(200, { "content-type": "text/event-stream" });

		const send = (message: JsonObject) =>
			response.write(`event: message\ndata: ${JSON.stringify({ jsonrpc: "2.0", ...message })}\n\n`);

		const box = `lb-elicit-${randomUUID()}`;
		let open = true;
		let terminal: string | undefined;

		const end = (value: JsonObject) => {
			open = false;
			boxes.delete(box);
			send({ id, result: value });
			response.end();
		};

		const decide = (decision: JsonObject) =>
			end({
				content: [
					{
						type: "text",
						text: JSON.stringify({
							hookSpecificOutput: { hookEventName: "PermissionRequest", decision },
						}),
					},
				],
			});

		let withdrawn = false;

		const withdraw = () => {
			if (withdrawn) {
				return;
			}

			withdrawn = true;
			boxes.delete(box);
			send({ method: "notifications/cancelled", params: { requestId: box, reason: "Answered." } });
		};

		boxes.set(box, (action) => {
			terminal = action;
			decide(
				action === "accept"
					? { behavior: "allow" }
					: {
							behavior: "deny",
							message: action === "cancel" ? "Cancelled in the terminal" : "Denied in the terminal",
						},
			);
		});

		send({
			id: box,
			method: "elicitation/create",
			params: { message: MESSAGE, requestedSchema: { type: "object", properties: {} } },
		});

		held.push({
			input,
			headers: request.headers,
			message: MESSAGE,
			terminal: () => terminal,
			inbox: (behavior) => {
				if (!open) {
					return false;
				}

				withdraw();
				decide(behavior === "allow" ? { behavior } : { behavior, message: "Not now." });

				return true;
			},
			timeUp: () => {
				withdraw();
				decide({ behavior: "deny", message: NOBODY });
			},
		});
	};

	return createServer((request, response) => void answer(request, response));
};

/** One command Codex must ask about, and what came of it. */
export interface Approval {
	/** What happened so far, in order. */
	readonly seen: ReadonlyArray<Seen>;
	/** Every approval Loopback was asked to hold. */
	readonly held: ReadonlyArray<Held>;
	/** Whether the command ran. */
	readonly ran: () => boolean;
	/** What the approval's hooks told the person at the terminal, in order. */
	readonly told: ReadonlyArray<string>;
	/** Every request the model was sent, in order. */
	readonly requests: ReadonlyArray<string>;
	/** What the person at the terminal answers Loopback's box with. */
	readonly answerBox: (action: "accept" | "decline" | "cancel") => void;
	/** What the person at the terminal answers Codex's own prompt with. */
	readonly answerCodex: (decision: "accept" | "decline") => void;
	readonly close: () => Promise<void>;
}

/** A hook as Codex lists it: its key, and the two hashes a person's trust in it is kept as. */
interface ListedHook {
	readonly key: string;
	readonly currentHash: string;
}

/** What the app server answers, of what this asks: a thread it started, or each folder's hooks. */
interface AppResult {
	readonly thread?: { readonly id: string };
	readonly data?: ReadonlyArray<{ readonly hooks: ReadonlyArray<ListedHook> }>;
}

/** A message of the app server's, as this reads one. */
interface AppMessage {
	readonly id?: number | string;
	readonly method?: string;
	readonly result?: AppResult;
	readonly error?: JsonObject;
	readonly params?: {
		readonly run?: {
			readonly eventName: string;
			readonly status: string;
			readonly entries: ReadonlyArray<{ readonly text: string }>;
		};
		readonly requestId?: number | string;
	};
}

/** Codex's app server, which a test speaks to. */
interface AppServer {
	/** Ends it, with everything it started: each may write to its home until it has ended. */
	readonly stop: () => Promise<void>;
	readonly send: (message: JsonObject) => void;
	readonly ask: (method: string, params: JsonObject) => Promise<AppResult>;
}

/** Codex's app server in `cwd`, speaking JSON on its stdio. */
const appServer = (
	env: NodeJS.ProcessEnv,
	cwd: string,
	heard: (message: AppMessage) => void,
): AppServer => {
	const isWindows = process.platform === "win32";
	const child = spawn(...codex("app-server"), { cwd, env, detached: !isWindows });
	const waiting = new Map<number | string | undefined, (message: AppMessage) => void>();
	let asked = 0;
	child.stderr.resume();

	createInterface({ input: child.stdout }).on("line", (line) => {
		// SAFETY: the app server writes one JSON message a line.
		// oxlint-disable-next-line typescript/no-unsafe-type-assertion -- what Codex sends, read as this shape; checking it would add a refusal.
		const message = JSON.parse(line) as AppMessage;

		if (message.method === undefined) {
			waiting.get(message.id)?.(message);
		} else {
			heard(message);
		}
	});

	const send = (message: JsonObject) => {
		child.stdin.write(`${JSON.stringify(message)}\n`);
	};

	const ask = async (method: string, params: JsonObject) => {
		asked += 1;
		const id = asked;

		const answered = new Promise<AppMessage>((resolve) => {
			waiting.set(id, resolve);
		});

		send({ id, method, params });
		const { result, error } = await answered;

		if (result === undefined) {
			throw new Error(`${method} failed: ${JSON.stringify(error)}`);
		}

		return result;
	};

	const stop = async () => {
		const ended = once(child, "close");

		// A process of its own group, which its id names once negative. Windows ends a tree by its first.
		if (child.pid !== undefined && isWindows) {
			spawnSync("taskkill", ["/pid", `${child.pid}`, "/t", "/f"]);
		} else if (child.pid !== undefined) {
			process.kill(-child.pid, "SIGKILL");
		}

		await ended;
	};

	return { stop, send, ask };
};

const HELLO = {
	clientInfo: { name: "codex-plugin-tests", title: "Tests", version: "0" },
	// Its plan mode is one of the app server's experimental fields.
	capabilities: { experimentalApi: true },
};

/** Trusts the plugin's hooks, as the person's "Trust all and continue" does. */
const trust = async (env: NodeJS.ProcessEnv, cwd: string, configPath: string) => {
	const { stop, send, ask } = appServer(env, cwd, () => {});
	await ask("initialize", HELLO);
	send({ method: "initialized" });

	const { data = [] } = await ask("hooks/list", { cwds: [cwd] });
	await stop();

	for (const { key, currentHash } of data.flatMap(({ hooks }) => hooks)) {
		const [hash, content] = currentHash.split("/");
		appendFileSync(
			configPath,
			[
				"",
				`[hooks.state.${JSON.stringify(key)}]`,
				`trusted_hash = "${hash}"`,
				// A Codex that keeps one hash alone gives one.
				content === undefined ? "" : `trusted_content_hash = "${content}"`,
				"",
			].join("\n"),
		);
	}
};

/** A thread of a Codex with the plugin in it. */
interface Thread {
	readonly root: string;
	readonly send: AppServer["send"];
	/** Starts a turn with one prompt. */
	readonly start: (mode?: "plan") => Promise<void>;
	readonly close: () => Promise<void>;
}

/** Starts a thread whose model takes the steps `stepsIn` gives for the test's folder. */
const startThread = async ({
	loopbackServer,
	otherServer,
	also,
	stepsIn,
	requests,
	heard,
}: {
	readonly loopbackServer: Server;
	/** One the project's own settings name loopback, in place of the person's. */
	readonly otherServer?: Server | undefined;
	/** What the person's environment has besides, or in place of the test's. */
	readonly also?: ((root: string) => NodeJS.ProcessEnv) | undefined;
	readonly stepsIn: (root: string) => ReadonlyArray<Step>;
	readonly requests: Array<string>;
	readonly heard: (message: AppMessage) => void;
}): Promise<Thread> => {
	const { root, env, project, configPath, config } = await install(await listen(loopbackServer));
	const modelServer = model(stepsIn(root), requests);
	const asking = modelConfig(await listen(modelServer));
	const trusting: Array<string> = [];

	if (otherServer !== undefined) {
		const url = `http://127.0.0.1:${await listen(otherServer)}/mcp`;
		mkdirSync(join(project, ".codex"));
		writeFileSync(
			join(project, ".codex", "config.toml"),
			`[mcp_servers.loopback]\nurl = "${url}"\n`,
		);
		trusting.push(`[projects.${JSON.stringify(project)}]`, 'trust_level = "trusted"');
	}

	writeFileSync(configPath, [...asking.top, config, ...asking.tables, ...trusting, ""].join("\n"));
	await trust(env, project, configPath);

	const { stop, send, ask } = appServer({ ...env, ...also?.(root) }, project, heard);
	await ask("initialize", HELLO);
	send({ method: "initialized" });

	const { thread } = await ask("thread/start", {
		cwd: project,
		approvalPolicy: "on-request",
		sandbox: "read-only",
	});

	if (thread === undefined) {
		throw new Error("Codex started no thread.");
	}

	const start = async (mode?: "plan") => {
		await ask("turn/start", {
			threadId: thread.id,
			input: [{ type: "text", text: "Start.", text_elements: [] }],
			...(mode === undefined
				? undefined
				: { collaborationMode: { mode, settings: { model: "fake-model" } } }),
		});
	};

	const close = async () => {
		await stop();

		for (const server of [loopbackServer, otherServer, modelServer]) {
			server?.close();
			server?.closeAllConnections();
		}

		await removeHome(root);
	};

	return { root, send, start, close };
};

/** What a turn in plan mode that ended with `say` had the model asked: each request, in order. */
export const planTurn = async (say: string): Promise<ReadonlyArray<string>> => {
	const requests: Array<string> = [];
	const { promise: over, resolve: ended } = Promise.withResolvers<void>();

	const thread = await startThread({
		loopbackServer: holding(() => {}, []),
		stepsIn: () => [{ say }, { say: "Done." }],
		requests,
		heard: ({ method }) => {
			if (method === "turn/completed") {
				ended();
			}
		},
	});

	try {
		await thread.start("plan");
		await over;
	} finally {
		await thread.close();
	}

	return requests;
};

/** The file the agent's command makes, which says it ran. */
const markerIn = (root: string) => join(root, "ran");

/** Starts a Codex whose agent runs a command it must ask about. */
export const startApproval = async (
	/** What the project's own server named loopback was asked to hold, where it has one. */
	heldByOther?: Array<Held>,
	also?: (root: string) => NodeJS.ProcessEnv,
): Promise<Approval> => {
	const seen: Array<Seen> = [];
	const held: Array<Held> = [];
	const requests: Array<string> = [];
	const told: Array<string> = [];
	const see = (what: Seen) => void seen.push(what);

	const boxes: Array<number | string> = [];
	const prompts: Array<number | string> = [];

	const { root, send, start, close } = await startThread({
		loopbackServer: holding(see, held),
		otherServer: heldByOther === undefined ? undefined : holding(see, heldByOther),
		also,
		stepsIn: (folder) => [
			{
				call: "exec_command",
				input: {
					cmd:
						process.platform === "win32"
							? `echo ran > "${markerIn(folder)}"`
							: `touch ${markerIn(folder)}`,
					sandbox_permissions: "require_escalated",
					justification: "Make a file?",
				},
			},
		],
		requests,
		heard: ({ id, method, params }) => {
			if (method === "mcpServer/elicitation/request" && id !== undefined) {
				boxes.push(id);
				see("box shown");
			} else if (method === "item/commandExecution/requestApproval" && id !== undefined) {
				prompts.push(id);
				see("codex asked");
			} else if (method === "serverRequest/resolved" && boxes.includes(params?.requestId ?? "")) {
				see("box gone");
			} else if (method === "hook/completed" && params?.run?.eventName === "permissionRequest") {
				see(`hook ${params.run.status}`);
				told.push(...params.run.entries.map(({ text }) => text));
			} else if (method === "turn/completed") {
				see("turn ended");
			}
		},
	});

	await start();

	return {
		seen,
		held,
		requests,
		told,
		ran: () => existsSync(markerIn(root)),
		answerBox: (action) => {
			send({
				id: boxes.at(-1),
				result: { action, content: action === "accept" ? {} : null, _meta: null },
			});
		},
		answerCodex: (decision) => {
			send({ id: prompts.at(-1), result: { decision } });
		},
		close,
	};
};
