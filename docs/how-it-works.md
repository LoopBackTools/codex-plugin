# How the plugin works

The plugin is Loopback's MCP server and five hooks. This page is for anyone changing the plugin or
checking what it does. To install and use it, the [plugin README](../plugin/README.md) is enough.

## The hooks

Four are scripts, with nothing installed: three Codex runs with `node`, and `guard.sh`, which runs
`guard.mjs` with it. Each reads one event on stdin and prints JSON, or nothing to leave things as they are.
None of them sends anything anywhere. The other
two, an approval's and a turn's end, are calls Codex makes to Loopback itself.

| Event                             | Script                  | Does                                                              |
| --------------------------------- | ----------------------- | ----------------------------------------------------------------- |
| `SessionStart`                    | `session-start.mjs`     | Tells the agent you answer from Loopback, and the project's name  |
| `PreToolUse`                      | `redirect-question.mjs` | Denies `request_user_input`, pointing the agent at `ask_question` |
| `PreToolUse`, `PermissionRequest` | `guard.sh`              | Denies the call where Loopback's server isn't yours               |
| `Stop`                            | `turn-end.mjs`          | Sends back a turn that ends by asking you something               |
| `Stop`                            | `guard.sh`              | Lets the turn end where Loopback's server isn't yours             |

- **The project** is the folder the repository is checked out in, the main checkout's from a worktree, or
  the working directory outside a repository.
- **A turn is sent back once.** Codex says whether a turn was already sent back (`stop_hook_active`), and
  the hook acts only when it says no.
- **What counts as asking** is read from the last paragraph of the agent's last message, on your machine
  (`asking.mjs`). Code and quoted text don't count.
- **A plan is left alone,** for Codex to put to you. In plan mode Codex takes the plan out of the message it
  gives a hook, so a turn is sent back only if Codex's session file has that same message, whole
  (`session-file.mjs`). With no such file, or one of another form, the turn is left alone.
- **Loopback not connected.** Each hook's words tell the agent to ask in its reply when it has no Loopback
  tools.

## Whose server it is

Codex tells a hook a server's name, and not who set it up. So the plugin reads that itself, from the
config.toml files Codex reads (`project-server.mjs`), before Loopback is asked anything.

- **Yours** is the plugin's, or the one named `loopback` in your own config.toml.
- **A project may name it too,** with the same address, and with how long a call has, which tools there are
  and which of them ask first. With anything else, and with any key the plugin doesn't know, it isn't yours.
- **Where it isn't yours,** approvals and Loopback's tools are refused, the agent is told to ask in its reply,
  and the two hooks that turn questions to Loopback do nothing. A turn ends there whatever any hook answers,
  one of your own among them. You are told as the session starts.
- **Which settings count:** those from the session's folder up to the project's root, whether you trust the
  project or not. A turn can run in another folder than its session began in, so the first line of Codex's
  session file is read too, which has that folder. Where it has another form, only the turn's own folder
  counts, and you are told so as the session starts.
- **What a session's first event finds is kept,** in the plugin's data folder, as Codex keeps a session's
  servers too. Codex runs no hook before the first prompt, so settings that change until then aren't seen.
- **TOML is read whole** (`toml.mjs`), with nothing installed. Settings that can't be read count as not yours,
  and so do a project's of more than 256 KB: Codex waits only so long for a hook.
- **Where `node` isn't there, or the check fails,** `guard.sh` refuses wherever the settings of
  the folder, or of one above it, have `mcp_servers` or a backslash in them. Codex passes over a hook that fails, so it never may.
- **On Windows** there is no `sh`, so Codex runs `guard.cmd` in its place (`commandWindows`). Without `node` it
  refuses every approval and every call of Loopback's tools, as nothing else there reads the settings. The
  other scripts are run by `run.cmd` there. Both use the `node` on the `PATH`.
- **Where the script itself doesn't run, or takes too long,** Codex refuses the call too (`onFailure`), from
  0.173.0 on.

## Approvals

`PermissionRequest` calls Loopback's `ask_permission` with the tool, its input as JSON, the session and the
working directory. Loopback puts the approval in the inbox, and a box in the terminal.

- **The input has a space before it** in `hooks.json`. Alone, the placeholder would send an object, and
  Loopback takes text.
- **The first answer wins.** Loopback takes the box away once the inbox answers. Deny, Cancel and Esc in the
  box are each a no.
- **Nobody answers.** Loopback denies the call, and the agent is told nobody answered in time. Codex isn't
  left to ask: its terminal shows the box until the call is answered, so its own prompt would come up in the
  box's place, where 2 is "Yes, and don't ask again" and not Deny.
- **Loopback's server 0.8.6 or later** takes these calls this way. One before 0.8.5 gives no decision, so
  Codex asks as it would without Loopback, and says a hook failed as each turn ends.

## A turn's end

`Stop` also calls Loopback's `terminal_answered` with the session, which closes the approvals that session
left open. The call has 10 seconds, and asks for no reply (`reply: "none"`), so Loopback answers `{}`: Codex
fails the hook on any other words. A turn that is sent back is told of each time it ends. When Loopback isn't
connected, Codex reports that the hook failed, and the turn ends as it would.

## The MCP server

`.mcp.json` names the server `loopback`, gives its calls an hour, and lists each tool the agent may call
as one to run without asking. `pnpm tools:sync` writes that list from `@loopbacktools/server`, and a test
fails while they differ. The tools that are another plugin's hooks' own are never on it.

## The tests

- `test/hooks.test.ts` runs each hook as Codex does, in real repositories.
- `test/toml.test.ts` holds the reading of TOML, and `test/whose-server.test.ts` whose server it is. For what a
  project can write, `codex mcp get` is the judge: the plugin has to say of each the same as Codex.
- `test/package.test.ts` checks the marketplace, the manifest, the server and the hooks' config.
- `test/codex` runs a real Codex, at the version package.json names, with the plugin installed into a home
  of its own. The approvals' tests drive its app server, so the keys in the terminal are checked by hand
  before a release. Its model and its Loopback are servers on the same machine, so no account is used.
- `test/release.test.ts` holds the server the tests use to its published release.
