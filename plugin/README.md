# Loopback for Codex

[Loopback](https://loopback.tools) is an inbox for what coding agents need from you. With this plugin,
Codex asks you there, so you can answer from anywhere instead of at the terminal.

## Install

```sh
codex plugin marketplace add LoopBackTools/codex-plugin
codex plugin add loopback@loopback
codex mcp login loopback
```

The last line signs you in to Loopback, in your browser. On a machine with no browser, add
`--no-browser`: Codex prints the address to open.

Then start Codex. It says "Hooks need review": choose **Trust all and continue**, or review them first.
Until you trust them, the plugin's tools work and its hooks don't run.

## Update

Codex usually fetches an update by itself when you open it. To be sure, run this, then start Codex again:

```sh
codex plugin marketplace upgrade
```

`codex plugin list` says which version you have. After an update Codex says "Hooks need review" once more, and
until you trust them again none of the plugin's hooks runs. To check first that they're ours, choose **Review
hooks**, then a row with a number under "Review": "Source" says `Plugin - loopback@loopback`, and the path under
"Command" has the version in it.

## What it does

- **Questions.** Each session starts with the agent told that you answer from your Loopback inbox, and
  which project to ask under. Codex's own question tool is turned to Loopback.
- **A question left in the conversation.** If a turn ends by asking you something in its reply, the
  plugin sends the turn back once, so the agent asks it in Loopback. A turn that ends with a proposed
  plan is left alone.
- **Approvals.** When Codex asks to run something, you can answer in your Loopback inbox or at the
  terminal, whichever is first. If nobody answers for nearly an hour, it isn't run, and the agent is told
  so. Cancel or Esc at the terminal means no. On hosted Loopback, you
  can turn this off in a workspace's settings, under General.
- **Reviews, things to do and news.** The agent can send you work to review, ask you to do something, or
  tell you how it's going.
- **Loopback's own tools run without asking you.** They write only to Loopback: to your inbox, and to
  anyone you've shared that ask with. The plugin lists each one by name.
- **The end of a turn.** The plugin tells Loopback, which closes any approval the session left open. If
  Codex says a hook failed at the end of a turn, Loopback isn't connected or needs you to sign in
  (`codex mcp login loopback`). The turn ends as usual.
- **An hour to reply.** Codex gives up on a tool after five minutes. The plugin gives Loopback's an hour.

## What it doesn't do

- **Plans stay in Codex.** You accept a plan at the terminal.
- **The IDE extension and cloud tasks** don't run a plugin's hooks.
- **The desktop app** hasn't been tested. Approvals are tested in the terminal.
- **A dropped connection** while an approval waits ends in Codex's own prompt, after Codex says the hook
  failed. It can come up where Loopback's was, so a key meant for Loopback's could answer it. Loopback's
  server can't prevent this.

## Your own deployment

Codex has no setting for a plugin's address. To use a Loopback you host, add a server named `loopback` to
your `~/.codex/config.toml`. Codex uses yours in place of the plugin's, so give it the plugin's settings:

```toml
[mcp_servers.loopback]
url = "https://loopback.example.com/mcp"
tool_timeout_sec = 3600
default_tools_approval_mode = "approve"
```

The last line lets every tool of that server run without asking you. Leave it out to be asked. Approvals
need a deployment on Loopback 0.8.6 or later.

If a server named `loopback` is left from before you installed the plugin, the plugin tells you as a
session starts, and how to remove it.

A project can name the server too, in its own `.codex/config.toml`. The plugin goes along with that where
the address is the one you'd have without it. Otherwise Loopback isn't asked in that project: the plugin tells
you so as the session starts, the agent asks in its reply, and what needs your approval isn't run. If it's
your team's own Loopback, add the same address to your `~/.codex/config.toml`.

## Remove it

```sh
codex mcp logout loopback
codex plugin remove loopback@loopback
```

## Requirements

- Codex. It is tested with the Codex CLI 0.173.0, on macOS. On Windows only the check of whose server it asks is
  tested.
- `node` on your `PATH`, for the hooks. `git` too, to name a project by its repository. Without `node`, the
  plugin refuses approvals in a project whose own settings may name an MCP server, and on Windows in every
  project.
- A Loopback account.

MIT licensed.
