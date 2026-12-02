# Benchmark

Twelve small, real coding tasks, run through the bridge exactly as users run them. It measures how well a model does as an agent: whether it finishes the work, how many follow-ups it needs, and how often its tool calls go wrong.

```powershell
node bench/run.js --model ollama:qwen3.5:9b
```

Options: `--only 01,05` runs some tasks, `--followups 2` sets how many follow-ups a task gets (default 2), `--timeout 15` sets the minutes per run, `--keep` keeps the task folders for inspection. Any model id works, including Antigravity's (`--model gemini-4-neon-high`), which spends quota.

## How a task runs

1. The task's starting files are copied to a fresh folder.
2. Its spec is dispatched with its agent role, as Claude would send it. Commands are not allowed, as in a default setup, so the agent cannot run the checks itself.
3. The acceptance check runs. If it fails, the bridge sends a follow-up with the check's message, the way Claude sends concrete fixes, up to `--followups` times.
4. The result records: passed on the first try, passed within the follow-ups, follow-ups used, tool calls that failed, and time.

Results go to `results/<model>__<hardware>.json` and `.md`, one pair per model and machine; a run with `--only` goes to a `.partial` file instead. Each full run rebuilds [LEADERBOARD.md](LEADERBOARD.md). `--submit` prints a link that proposes your result for the public leaderboard (a pull request); nothing is sent unless you open it.

## The tasks

| # | Task | Agent |
| --- | --- | --- |
| 01 | Add unit tests (they must catch broken code) | Test engineer |
| 02 | Fix an off-by-one bug from a bug report | Back-end engineer |
| 03 | Rename a function across three files | Back-end engineer |
| 04 | Add input validation with an exact error message | Back-end engineer |
| 05 | Write a README from the code | Technical writer |
| 06 | Add a CLI flag with error handling | Back-end engineer |
| 07 | Convert a callback to async/await | Back-end engineer |
| 08 | Build a small HTML form with a client-side check | Front-end engineer |
| 09 | Fix a failing test without changing the test | Back-end engineer |
| 10 | Extract a helper and remove duplication | Back-end engineer |
| 11 | Add a config option with a default and validation | Back-end engineer |
| 12 | Implement a function from a written specification | Back-end engineer |

Every task has a reference solution. `npm test` checks that each acceptance check fails on the starting files and passes on the solution, so a pass in a run means the work was really done.

**Safety:** the acceptance checks load and run the code the model wrote, with your privileges. Benchmark models you trust, or run it in a container or a VM.
