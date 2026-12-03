# Loopback's Codex plugin

[Loopback](https://loopback.tools) is an inbox for what coding agents need from you. This repository is its
plugin for [Codex](https://developers.openai.com/codex), and the marketplace Codex installs it from.

```sh
codex plugin marketplace add LoopBackTools/codex-plugin
codex plugin add loopback@loopback
codex mcp login loopback
```

- [What it does, and how to use it](plugin/README.md)
- [How it works](docs/how-it-works.md)
- [Changes](CHANGELOG.md)

## Develop

```sh
pnpm install
pnpm audit
pnpm typecheck
pnpm lint
pnpm format:check
pnpm test
```

The tests run a real Codex, with a model and a Loopback of their own, and need no account.

MIT licensed.
