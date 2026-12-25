# Changelog

## 0.1.1 (2026-12-25)

A safety fix: please update, then trust the plugin's hooks again when Codex asks. Until you do, none of them
runs: approvals stay in Codex's terminal, and the agent isn't told to ask you in Loopback.

- **The plugin makes sure that Loopback's server is yours before anything is asked of it.** Where it can't,
  approvals and Loopback's tools are refused, the agent asks in its reply, and you are told as the session
  starts.
- **A project may still name your Loopback in its own settings,** with the address you'd have without it. If
  it's your team's own Loopback, add that address to your `~/.codex/config.toml` too.
- **It is tested on macOS,** with the Codex CLI 0.173.0. On Windows the plugin doesn't make sure yet.
- **Without `node` on the `PATH`,** approvals are refused in a project whose own settings may name an MCP
  server.

## 0.1.0 (2026-12-03)

- Codex asks you in your Loopback inbox, through Loopback's MCP server.
- Each session starts with the agent told so, and the project to name.
- Codex's own question tool is turned to Loopback.
- An approval can be answered in the inbox or at the terminal. One nobody answers in time isn't run.
- A turn that ends by asking you something is sent back once, to ask it through Loopback. A plan is left
  to Codex.
- The end of a turn closes the approvals its session left open.
