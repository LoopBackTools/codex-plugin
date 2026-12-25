# Changelog

## 0.1.1 (2026-12-25)

A safety fix. Codex usually fetches it by itself when you open it. The next time you start Codex, it says "Hooks
need review" and that 8 hooks are new or changed. That is this update: choose **Trust all and continue**.

- **To check first that it's ours,** choose **Review hooks**, then a row with a number under "Review". "Source"
  says `Plugin - loopback@loopback`, and the path under "Command" has `0.1.1` in it.
- **Until you trust the hooks, none of them runs.** Approvals stay in Codex's terminal, and the agent isn't told
  to ask you in Loopback. Codex may say "Hook failed: plugin contents changed; hook approval required". Nothing
  is broken: start Codex again, and trust them.
- **To be sure you have it,** run `codex plugin marketplace upgrade`. `codex plugin list` then says 0.1.1.

What changed:

- **The plugin makes sure that Loopback's server is yours before anything is asked of it.** Where it can't,
  approvals and Loopback's tools are refused, the agent asks in its reply, and you are told as the session
  starts.
- **A project may still name your Loopback in its own settings,** with the address you'd have without it. If
  it's your team's own Loopback, add that address to your `~/.codex/config.toml` too.
- **Without `node` on the `PATH`,** approvals are refused in a project whose own settings may name an MCP
  server. On Windows they are refused in every project then, and so are Loopback's tools.
- **Where the check doesn't run or takes too long,** Codex 0.173.0 or later refuses the call.
- **On Windows every hook has a script of its own,** which uses the `node` on your `PATH`.
- **It is tested with the Codex CLI 0.173.0,** on macOS. On Windows only that check is tested.

## 0.1.0 (2026-12-03)

- Codex asks you in your Loopback inbox, through Loopback's MCP server.
- Each session starts with the agent told so, and the project to name.
- Codex's own question tool is turned to Loopback.
- An approval can be answered in the inbox or at the terminal. One nobody answers in time isn't run.
- A turn that ends by asking you something is sent back once, to ask it through Loopback. A plan is left
  to Codex.
- The end of a turn closes the approvals its session left open.
