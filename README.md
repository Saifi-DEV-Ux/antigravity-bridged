# Antigravity Bridged

**Claude thinks. Antigravity codes. You watch it happen.**

Antigravity Bridged is an [MCP](https://modelcontextprotocol.io) server that turns [Claude Code](https://claude.com/claude-code) into the architect of your project and [Google Antigravity](https://antigravity.google) into its engineering team. Claude plans the work, writes precise specs and hands each one to an Antigravity agent with a role and a model. It then reviews the code that comes back and sends fixes until the work is right. A live console shows the whole exchange as it happens, and lets you steer the agents.

![Live map: Claude assigns three tasks to three Antigravity agents working in parallel, each with its own role and model, and the files they touch](docs/images/live-map.png)

<sub>Example: three agents working in parallel on a sample to-do app. Each card shows the agent's role, its model, its current step and its clock; the files on the right are wired to every agent that touched them.</sub>

## How it works

```
                        ┌───────────────────────────────┐
                        │          Claude Code          │
                        │         (the architect)       │
                        │   plan → spec → review → fix  │
                        └──────┬─────────┬─────────┬────┘
           antigravity_dispatch│         │         │  summary, changed files, report
               (role + model)  ▼         ▼         ▼
                ┌──────────────┐ ┌──────────────┐ ┌──────────────┐
                │ Front-end    │ │ Technical    │ │ Test         │   Antigravity agents,
                │ engineer     │ │ writer       │ │ engineer     │   one per task,
                │ gemini-4-…   │ │ gemini-3.8-… │ │ claude-…     │   in parallel
                └──────┬───────┘ └──────┬───────┘ └──────┬───────┘
                       └────────────────┼────────────────┘
                                        ▼
                   your-project/.bridge/   tasks · reports · runs · live timeline
                                        │
                                        ▼
                   Live Console  http://localhost:4590   (and inside Antigravity IDE)
```

- **A team, not a single bot.** Each task runs as its own Antigravity agent, named by its role ("Front-end engineer", "Technical writer") and always on a model Claude picks for the job. Several can run at once, and each is credited only with the files it touched.
- **A real review loop.** Claude reads every change and runs the checks itself. Fixes continue the same Antigravity conversation, so the agent keeps its context.
- **You see everything, live.** Specs, every step each agent takes, results and reviews stream into the console, the live map and your editor.
- **You stay in control.** Pick the agents' model, mode, command permission and time limit, or stop a run. Your settings override Claude's.
- **No copy-paste.** Claude drives Antigravity through its CLI (`agy`), headlessly. Long tasks run in detached workers, so a 20-minute job never hits a tool timeout.
- **Everything on disk, zero dependencies.** Specs, reports, logs and the live timeline live in `.bridge/`. Node 18+ only, on Windows, macOS and Linux.

## Requirements

- [Node.js](https://nodejs.org) 18 or newer
- [Claude Code](https://claude.com/claude-code) (CLI, desktop app or IDE extension)
- [Antigravity](https://antigravity.google), signed in, with its CLI `agy` installed (it ships with Antigravity at `~/.gemini/bin/agy`)

## Install

### As a Claude Code plugin (recommended)

In Claude Code, run:

```
/plugin install antigravity-bridged --marketplace Saifi-DEV-Ux/antigravity-bridged
```

On a Claude Code version older than 2.1.275, add the marketplace first, then install:

```
/plugin marketplace add Saifi-DEV-Ux/antigravity-bridged
/plugin install antigravity-bridged@antigravity-bridged
```

From a terminal, use `claude plugin marketplace add Saifi-DEV-Ux/antigravity-bridged` and `claude plugin install antigravity-bridged@antigravity-bridged`.

The plugin brings the MCP server and the `antigravity-bridged` skill, which teaches Claude the architect workflow. Install it for your user (the default), not for a single project, so the bridge works in every project you open. Then run `/reload-plugins` or restart Claude Code. Update it later from `/plugin`, or with `claude plugin update antigravity-bridged`.

If you installed the bridge with `install.ps1` or `install.sh` before, remove that copy first (`install.ps1 -Uninstall` or `./install.sh --uninstall`), or Claude will see every tool twice.

### With the installer script

For Claude Code setups without plugins, or to run the bridge from a clone you edit:

```powershell
git clone https://github.com/Saifi-DEV-Ux/antigravity-bridged.git
cd antigravity-bridged
powershell -ExecutionPolicy Bypass -File .\install.ps1
```

On macOS or Linux, run `./install.sh` instead.

The installer registers the MCP server in Claude Code for your user (`~/.claude.json`, with a backup) and copies the skill to `~/.claude/skills/`. Restart Claude Code afterwards, and keep the cloned folder where it is, since Claude Code runs the server from there. To remove it, run `install.ps1 -Uninstall` (or `./install.sh --uninstall`).

### Antigravity IDE extension (optional)

The extension brings the live view into Antigravity IDE or VS Code. It isn't part of the Claude Code plugin. Install it from a clone:

```powershell
node scripts/package-extension.js --install
```

## Usage

Open any project in Claude Code and ask for what you want:

> Plan a login page with email and password, then have Antigravity build it.

> Have a front-end engineer add dark mode and, at the same time, a technical writer write the README.

Claude will:

1. read your code and split the work into reviewable tasks,
2. write a spec for each one (goal, files, steps, constraints, acceptance checks),
3. assign each task to an agent with a role and a model, in parallel when the tasks touch different files,
4. read the changed files and run the checks itself,
5. approve the work, or send concrete fixes to the same agent.

## Live Console

It opens on its own with the first task, at `http://localhost:4590`. To open it yourself, run `node server/console.js`, or ask Claude to call `antigravity_console`.

![Transcript: Claude's spec, every step of the agent with timings, its reply, the result and Claude's review](docs/images/transcript.png)

- **Transcript.** One column, the speaker named on every message: Claude's spec, every step of the agent (read, edit, create, run, think) with its timing, the agent's reply, the files it changed, and Claude's review. Repeated steps fold into one line; files open in a viewer with one click.
- **Live map.** Claude, one card per agent at work (role, model, current step, clock), and the files wired to the agents that touched them. Specs, results and reviews travel between Claude and each agent; reads and edits travel between agents and files. Replay any finished task at 1×, 4× or 16×.
- **Agent settings.** Pick the model (Gemini, Claude, GPT-OSS…), the mode, whether terminal commands are allowed, and a time limit. Your choices override Claude's, and Claude is told which ones you set.
- **Control and context.** A stop button, live timers, action and token counters, a stepper for unfinished tasks, a task list you can hide, and history from before the live feed rebuilt from `.bridge/`.
- **Made to be read.** Dark and light themes, keyboard navigation, screen-reader support and WCAG AA contrast.

### Inside Antigravity IDE

<img src="docs/images/ide-panel-light.png" alt="The console in a narrow side panel, light theme: Claude at the top and one card per agent with its files" width="300" align="right">

The extension in `extension/` puts the work in front of you while you code:

- the Live Console in a panel beside your code, opening on its own when work starts, in the editor's theme,
- a status bar with the agent's current step (`⟳ Front-end engineer: Editing index.html`),
- each file opening as an agent edits it, with the changed lines highlighted,
- notifications when Claude assigns a task, an agent finishes, or Claude approves or asks for fixes,
- a live log in the Output panel (`Antigravity Bridged`).

After installing it, reload the window and open the project folder Claude sends tasks for.

<br clear="right">

## Tools

| Tool | What it does |
| --- | --- |
| `antigravity_dispatch` | Assign a new task to an agent. Returns status, the agent's summary, changed files and its report. |
| `antigravity_followup` | Send fixes on a task, in the same Antigravity conversation. |
| `antigravity_wait` | Keep waiting for a task that's still running. |
| `antigravity_get_task` | Status, run history, last result and full report of a task. |
| `antigravity_list_tasks` | All tasks in the project. |
| `antigravity_review` | Record a verdict: `approved` or `changes_requested`. |
| `antigravity_cancel` | Stop a running task. |
| `antigravity_models` | List the models available in Antigravity. |
| `antigravity_console` | Start the Live Console if needed and return its URL. |

Options for `dispatch` and `followup`:

| Option | Default | Meaning |
| --- | --- | --- |
| `project_dir` | current folder | Absolute path of the project |
| `agent` | none | Role name of the agent, e.g. `"Front-end engineer"`. Shown in the console and given to Antigravity as its role |
| `model` | **required** for dispatch | Any id from `antigravity_models`. A follow-up reuses the task's model; a model you set in the console takes precedence |
| `mode` | `accept-edits` | `accept-edits`, `auto` or `plan` |
| `skip_permissions` | `false` | Let Antigravity run any terminal command without asking |
| `timeout_minutes` | `30` | Hard limit for the run (1 to 240) |
| `wait_seconds` | `300` | How long the call blocks before returning `running` |

## Configuration

Optional environment variables. With the installer script, set them in the `env` block of the server entry in `~/.claude.json`. With the plugin, set them in the environment Claude Code starts from, since the server inherits it.

| Variable | Purpose |
| --- | --- |
| `AGY_PATH` | Full path to `agy` if it isn't in `~/.gemini/bin` or on your `PATH` |
| `AGY_DEFAULT_MODEL` | Model used when neither Claude nor you picked one |
| `AGY_DEFAULT_MODE` | Default execution mode |
| `AGB_CONSOLE_PORT` | Live Console port (default `4590`) |
| `AGB_NO_CONSOLE` | Set to `1` to never start the console automatically |

## The `.bridge/` folder

```
.bridge/
├── tasks/
│   ├── 001-login-page.md            spec written by Claude
│   ├── 001-login-page.followup-2.md fixes written by Claude
│   └── 001-login-page.json          agent, status and run history
├── reports/
│   └── 001-login-page.md            report written by the agent
├── runs/                            raw output and logs (safe to delete)
├── timeline.ndjson                  live feed shown in the console
└── config.json                      agent settings you chose in the console
```

Commit it if you want a written history of how your project was built, or add `.bridge/` to `.gitignore`.

## Security

- By default agents run in `accept-edits` mode: they can edit files in the project, and terminal commands follow Antigravity's own permission settings.
- `skip_permissions: true` passes `--dangerously-skip-permissions` to Antigravity, which lets it run any command. The skill tells Claude to use it only when you allow it, and you can allow or block commands yourself in the console.
- The console listens on `127.0.0.1` only, refuses requests from other sites or host names, only shows projects the bridge has worked in, and never shows `.git`, `node_modules` or `.env*` files.
- The server only touches the project folder you give it and its own `.bridge/` folder. It sends nothing over the network itself; Antigravity and Claude talk to their own services as usual.

## Development

```powershell
npm test
```

```powershell
npm run test:live
```

`npm test` runs the end-to-end suite against a fake `agy` (fast, no quota): dispatch and follow-ups, agent roles and required models, per-agent file credit (including projects opened through a symlink), the live timeline, settings precedence, history rebuilt from files, and console security. CI runs it on Linux, Windows and macOS with Node 18, 20 and 22. `npm run test:live` runs it against your real Antigravity and spends a little quota.

| File | Role |
| --- | --- |
| `server/index.js` | MCP layer: tools, and starting the console |
| `server/bridge.js` | Task store, and the worker that drives `agy` and writes the live timeline |
| `server/console.js`, `server/console.html` | The Live Console: a zero-dependency local server and a single-page UI |
| `extension/` | The Antigravity IDE / VS Code extension (`scripts/package-extension.js` builds the `.vsix`) |
| `skills/antigravity-bridged/SKILL.md` | The skill that teaches Claude the architect workflow |
| `.claude-plugin/` | The Claude Code plugin manifest, and the marketplace that lists it |

## بالدارجة

**Claude يخمّم، Antigravity يكتب الكود، ونتا تشوف كلش قدامك.**

Antigravity Bridged يخلّي Claude Code هو المهندس تاع البروجي، وAntigravity هو الفريق اللي يكتب الكود. Claude يخطّط، يكتب spec لكل tâche، ويعطيها لـ agent عندو اسم (كيما "Front-end engineer" ولا "Technical writer") وموديل يختارو حسب الخدمة. بزاف agents يقدرو يخدمو في نفس الوقت، كل واحد على ملفاتو. من بعد Claude يراجع الكود ويجرّبو، ويطلب التصليحات حتى تولّي الخدمة مليحة.

**الـ Live Console** (`http://localhost:4590`): تشوف فيها الهدرة كاملة لايف، كل خطوة تاع كل agent، والـ Live map اللي يبان فيها Claude والـ agents والملفات والمساجات تمشي بيناتهم. تقدر تختار الموديل والصلاحيات، توقّف agent، وتعاود تشوف أي tâche كمّلت (replay).

**في Antigravity IDE:** l'extension تحطّلك الـ console جنب الكود، والملف يتحل وحدو كي الـ agent يبدّل فيه، والسطورة اللي تبدّلو يتلوّنو.

**التثبيت:** في Claude Code اكتب `/plugin install antigravity-bridged --marketplace Saifi-DEV-Ux/antigravity-bridged` وثبّتو للـ user باش يخدم في كامل البروجيات. إذا كنت ثبّتو من قبل بـ `install.ps1`، نحّيه بـ `install.ps1 -Uninstall` قبل. باش تزيد l'extension: `node scripts/package-extension.js --install`.

**الاستعمال:** قول لـ Claude مثلاً: "خلّي front-end engineer يزيد dark mode، وفي نفس الوقت technical writer يكتب الـ README". هو يتكفّل بالباقي.

## Disclaimer

Antigravity Bridged is an independent community project. It is not affiliated with, endorsed by, or sponsored by Google or Anthropic. Antigravity is a trademark of Google LLC; Claude is a trademark of Anthropic, PBC.

## License

[MIT](LICENSE)
