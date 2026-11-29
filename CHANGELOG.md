# Changelog

## 1.1.0 (2026-11-29)

Watch Claude and Antigravity work together, live.

- **Live Console** (`server/console.js`, `http://localhost:4590`): Claude's specs, reviews and follow-ups, plus every Antigravity step streamed as it happens. Includes a file viewer, a stop button, live counters and a per-task pipeline. Starts on its own with the first task. New tool: `antigravity_console`.
- **User-controlled agent settings**: pick Antigravity's model, mode, terminal-command permission and time limit in the console. They override Claude's arguments, and Claude is told which ones the user set (`.bridge/config.json`).
- **Streaming runs**: the worker uses `agy --output-format stream-json` and writes a live feed to `.bridge/timeline.ndjson`. Blocked commands are reported back to Claude.
- **Antigravity IDE / VS Code extension** (`extension/`): the Live Console in a panel, a status bar that shows the current step, files that open as they are edited with changed lines highlighted, notifications and a live log. `node scripts/package-extension.js --install` builds the `.vsix` with no dependencies and installs it.
- Console security: binds to `127.0.0.1`, refuses foreign `Host` and cross-site `Origin`, serves only registered projects, and never shows `.git`, `node_modules` or `.env*` files.
- Tests cover the timeline, settings precedence, the project registry and console security.

## 1.0.0 (2026-11-29)

First release.

- MCP server with 8 tools: `antigravity_dispatch`, `antigravity_followup`, `antigravity_wait`, `antigravity_get_task`, `antigravity_list_tasks`, `antigravity_review`, `antigravity_cancel`, `antigravity_models`.
- Drives the Antigravity CLI (`agy`) headlessly. Each run happens in a detached worker, so long tasks survive tool-call timeouts.
- Per-project `.bridge/` folder with specs, status, reports and raw logs.
- Follow-ups continue the same Antigravity conversation.
- Detects changed files on every run.
- One-command installer for Windows, macOS and Linux, plus a Claude Code skill that defines the architect workflow.
- Zero dependencies.
