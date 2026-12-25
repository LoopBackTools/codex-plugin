# Changelog

## 0.1.1 (2026-12-25)

This is a security update. Run `codex plugin marketplace upgrade`, restart Codex, and trust the plugin's hooks
when it asks.

- On Windows, turn the plugin off until the next version, as this one isn't tested there:
  `codex plugin remove loopback@loopback`.
- Until you trust them, the hooks don't run, and approvals stay in the terminal.
- Where the plugin can't make sure of Loopback's server, approvals are refused, and you're told why.
- If a project's settings name your team's own Loopback, add the same address to your `~/.codex/config.toml`.
- The hooks need Node.js 22 or later on your `PATH`, and Codex 0.148.0 or later in projects with settings of
  their own. Approvals are refused without them.

## 0.1.0 (2026-12-03)

- Codex asks you in your Loopback inbox, through Loopback's MCP server.
- Each session starts with the agent told so, and the project to name.
- Codex's own question tool is turned to Loopback.
- An approval can be answered in the inbox or at the terminal. One nobody answers in time isn't run.
- A turn that ends by asking you something is sent back once, to ask it through Loopback. A plan is left
  to Codex.
- The end of a turn closes the approvals its session left open.
