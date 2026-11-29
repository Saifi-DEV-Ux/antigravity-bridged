# Changelog

## 1.0.0 (2026-11-29)

First release.

- MCP server with 8 tools: `antigravity_dispatch`, `antigravity_followup`, `antigravity_wait`, `antigravity_get_task`, `antigravity_list_tasks`, `antigravity_review`, `antigravity_cancel`, `antigravity_models`.
- Drives the Antigravity CLI (`agy`) headlessly. Each run happens in a detached worker, so long tasks survive tool-call timeouts.
- Per-project `.bridge/` folder with specs, status, reports and raw logs.
- Follow-ups continue the same Antigravity conversation.
- Detects changed files on every run.
- One-command installer for Windows, macOS and Linux, plus a Claude Code skill that defines the architect workflow.
- Zero dependencies.
