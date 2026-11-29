# Changelog

## 1.3.1 (2026-11-29)

- New plugin icon.

## 1.3.0 (2026-11-29)

Install it as a Claude Code plugin.

- **Claude Code plugin**: the repo is now a plugin and its own marketplace (`.claude-plugin/`). `/plugin install antigravity-bridged --marketplace Saifi-DEV-Ux/antigravity-bridged` installs the MCP server and the skill in one step, with no cloning and no changes to `~/.claude.json`. The server registers as `plugin:antigravity-bridged:bridge`.
- The skill moved from `skill/` to `skills/antigravity-bridged/`, the plugin layout. `install.ps1` and `install.sh` still work and copy it from there.
- A worker that dies mid-run is reported with its reason and a pointer to its log, instead of a bare `failed`.
- Tests check that the plugin manifest, the marketplace entry and `package.json` agree.
- Releases: the plugin's version comes from `.claude-plugin/plugin.json`, so bump it with `package.json` to ship an update to plugin users.

## 1.2.0 (2026-11-29)

A team of agents, and a live map of them at work.

- **Agent roles**: `antigravity_dispatch` takes `agent`, a role name ("Front-end engineer", "Technical writer"). Antigravity gets it as its role; the console and the IDE extension show it.
- **The model is always explicit**: dispatch refuses without a `model` (from Claude, the user's console setting or `AGY_DEFAULT_MODEL`), and a follow-up reuses the task's model.
- **Parallel agents**: each run is now credited only with the files it wrote or edited, not with files other agents changed in the same folder meanwhile.
- **Live map** tab in the console: Claude, one card per agent (role, model, current step, clock), files wired per agent, packets for specs, results, reviews, reads and edits, an activity log, and replay at 1×/4×/16×. Reduced motion respected.
- **Redesigned console**: one transcript column naming the speaker on every message, quiet graphite palette, line icons, history from before the live feed rebuilt from `.bridge/` files, a task list you can hide, and accessibility fixes (live region, focus, contrast, keyboard drawers).
- Fixes: failed tool steps (`ERROR`) no longer show as still running; a reconnect no longer replays history as live; a replay stops at once when you switch tasks.
- The IDE extension follows the editor's theme and shows agent names.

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
