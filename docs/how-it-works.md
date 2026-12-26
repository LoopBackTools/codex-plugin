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

Codex tells a hook a server's name, and not who set it up. So before Loopback is asked anything, the plugin
asks Codex which server it takes (`project-server.mjs`): `codex mcp get loopback --json`, once in the session's
folder and once at the top of the disk, where no project's settings reach. Both have to name the same one.

- **Yours** is the plugin's, or the one named `loopback` in your own config.toml.
- **A project may name it too,** as long as its address and what it is sent stay the same.
- **Where it isn't yours,** approvals and Loopback's tools are refused, the agent is told to ask in its reply,
  and the two hooks that turn questions to Loopback do nothing. A turn ends there whatever any hook answers,
  one of your own among them. You are told as the session starts.
- **Codex is asked only where there is something to ask:** where the session's folder, or one above it, has a
  `.codex/config.toml` that isn't your own. Nothing else in a project can name a server.
- **Whether you trust the project or not** makes no difference: Codex is asked as if you did. Trust can be given
  as Codex is started, where the plugin can't see it.
- **Codex has to answer.** Where `codex` isn't on the `PATH`, can't read the settings, or takes more than 20
  seconds, it counts as not yours. So it does where settings lie at the top of the disk itself, and with a Codex
  before 0.148.0, which doesn't say that a server has a helper for its headers.
- **A helper for headers** (`http_headers_helper`) is one thing Codex says only that it is there. In a project with
  settings of its own, a server with one counts as not yours.
- **The folder the session began in** counts, as a turn can run in another. The first line of Codex's session file
  has it. Where that line has another form, only the turn's own folder counts, and you are told so as the session
  starts.
- **A turn's folder that isn't there** counts as one Codex can't be asked about, so approvals are refused until a
  turn runs in one that is.
- **What a session's first event finds against a server is kept,** in the plugin's data folder, as Codex keeps a
  session's servers too. Codex runs no hook before the first prompt, so settings that change until then aren't seen.
- **Where `node` isn't there, or the check fails,** `guard.sh` refuses every approval and every call of Loopback's
  tools, and says why. On Windows, which has no `sh`, `guard.cmd` does the same (`commandWindows`), and `run.cmd`
  runs the other scripts.
- **On Windows, Codex gives a hook's line to PowerShell,** which runs a quoted path only behind `&`. It gives it to
  `cmd.exe` only where there is no PowerShell. The line fails there, and Codex refuses the call.
- **Where `codex` gives no answer within 20 seconds,** it is ended with everything it started, and approvals are
  refused.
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
