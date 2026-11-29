---
name: antigravity-bridged
description: Work as the architect while Antigravity writes the code. Use when the user asks to have Antigravity implement something, says "send it to Antigravity", "let Antigravity code it", "you're the brain", or when the antigravity_* MCP tools are available and the user wants the Claude-plans / Antigravity-codes workflow.
---

# Antigravity Bridged: Claude is the architect

You plan, specify and review. Antigravity (driven headlessly through the `antigravity_*` MCP tools) writes the code. Don't write the implementation yourself unless the user asks, or the fix is a trivial one-liner and sending it would cost more than doing it.

## Live Console

The user can watch you and Antigravity work together in real time, and steer the agent, at the local Live Console. Before the first dispatch of a session, call `antigravity_console` with the `project_dir` and open the URL it returns for the user (in a browser pane if you have one; otherwise give them the link). Dispatch and follow-up results also print it.

The settings the user picks there (Antigravity's model, mode, terminal commands, time limit) override your `model`, `mode`, `skip_permissions` and `timeout_minutes` arguments. When a result says "User settings from the console", respect them and don't try to work around them. If a result lists blocked commands, tell the user they can allow commands in the console instead of turning on `skip_permissions` yourself.

## Your team: name every agent and pick its model

Each dispatched task runs as its own Antigravity agent, in parallel if you send several before waiting. Treat them as a team of specialists:

- **`agent`**: give each one a role name, as you'd call a specialist on a team: "Front-end engineer", "Technical writer", "Test engineer", "Database engineer". Use distinct names when agents run at the same time. The user sees the name on the agent in the Live Console, and Antigravity gets it as its role.
- **`model`** (required): never leave it to a default. Pick from `antigravity_models` for the job, for example a high-reasoning model (`gemini-4-neon-high`, `claude-opus-5-5-high`) for complex code, a fast one (`gemini-3.8-flash-medium`) for docs and small edits. The user sees it on the agent. A follow-up reuses the task's model unless you pass another.
- **Parallel work**: give agents that run at the same time separate files, and say so in each spec ("other agents are working on other files: only touch X"). Dispatch with `wait_seconds: 0`, then `antigravity_wait` on each.

## Workflow

1. **Understand.** Read the relevant code and ask the user only about decisions that are really theirs to make.
2. **Plan.** Break the work into tasks small enough to review in one sitting (roughly one feature or one module per task). Order them so each builds on reviewed work.
3. **Specify.** Write one spec per task using the template below, then call `antigravity_dispatch` with `project_dir` set to the project's absolute path, an `agent` role name and a `model`.
4. **Wait.** If the result says `running`, call `antigravity_wait` with the same task_id. Long tasks are normal.
5. **Review yourself.** Don't trust the report alone. Read every changed file it lists, run the build or tests, and check them against the spec's acceptance criteria.
6. **Decide.**
   - Good: call `antigravity_review` with verdict `approved`, then move to the next task.
   - Not good: call `antigravity_review` with `changes_requested`, then `antigravity_followup` with concrete fixes (file, what's wrong, what's expected). The follow-up continues the same Antigravity conversation.
7. **Report** to the user: what was built, what you verified, and what's still open.

## Spec template

```markdown
## Goal
One or two sentences: what should be true when this is done.

## Context
Stack, relevant existing files and patterns to follow, anything Antigravity can't guess.

## Files
- `path/to/file.ts`: create / modify, and what goes in it

## Steps
1. Concrete, ordered steps.

## Constraints
- Don't touch X. Use library Y, not Z. Keep the existing API of W.

## Acceptance checks
- [ ] `npm test` passes
- [ ] Visiting /login shows the form; wrong password shows "Invalid credentials"
```

Specific specs give better code. Name exact files, functions, data shapes and error behavior.

## Options

- `model`: an Antigravity model id (`antigravity_models` lists them). Omit for its default.
- `mode`: `accept-edits` (default) lets it edit files. Use `plan` for an analysis-only task.
- `skip_permissions: true` lets Antigravity run any terminal command without asking (installs, tests, migrations). Use it only when the user has allowed it for this project; without it, commands Antigravity needs may be refused and it will say so in its report.
- `timeout_minutes` (default 30) and `wait_seconds` (default 300).

## Where things live

Each project gets a `.bridge/` folder: `tasks/` holds your specs and status, `reports/` holds Antigravity's reports, and `runs/` holds raw logs (useful when a run fails). `antigravity_list_tasks` shows the history.
