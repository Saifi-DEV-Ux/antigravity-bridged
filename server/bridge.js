'use strict';
// Core of the Antigravity Bridged: task store (.bridge/ in each project) and the
// worker that drives the Antigravity CLI (agy) headlessly.

const fs = require('fs');
const path = require('path');
const os = require('os');
const { spawn, spawnSync } = require('child_process');

const BRIDGE_DIR = '.bridge';
const SKIP_DIRS = new Set([
  '.git', 'node_modules', BRIDGE_DIR, 'dist', 'build', '.next', '.nuxt', 'out',
  '__pycache__', '.venv', 'venv', 'target', '.gradle', '.idea', '.vscode', 'coverage',
]);
const MAX_SNAPSHOT_FILES = 50000;

// ---------- paths ----------

function findAgy() {
  if (process.env.AGY_PATH && fs.existsSync(process.env.AGY_PATH)) return process.env.AGY_PATH;
  const exe = process.platform === 'win32' ? 'agy.exe' : 'agy';
  const home = path.join(os.homedir(), '.gemini', 'bin', exe);
  if (fs.existsSync(home)) return home;
  const which = spawnSync(process.platform === 'win32' ? 'where' : 'which', ['agy'], { encoding: 'utf8' });
  const first = (which.stdout || '').split(/\r?\n/).find(Boolean);
  if (first && fs.existsSync(first.trim())) return first.trim();
  throw new Error('Antigravity CLI (agy) not found. Install Antigravity, or set AGY_PATH to agy.exe.');
}

function paths(projectDir, taskId) {
  const root = path.join(projectDir, BRIDGE_DIR);
  const p = {
    root,
    tasks: path.join(root, 'tasks'),
    reports: path.join(root, 'reports'),
    runs: path.join(root, 'runs'),
  };
  if (taskId) {
    p.spec = path.join(p.tasks, `${taskId}.md`);
    p.meta = path.join(p.tasks, `${taskId}.json`);
    p.report = path.join(p.reports, `${taskId}.md`);
  }
  return p;
}

function ensureDirs(projectDir) {
  const p = paths(projectDir);
  for (const d of [p.root, p.tasks, p.reports, p.runs]) fs.mkdirSync(d, { recursive: true });
  const readme = path.join(p.root, 'README.md');
  if (!fs.existsSync(readme)) {
    fs.writeFileSync(readme,
      '# .bridge\n\nWritten by Antigravity Bridged.\n\n' +
      '- `tasks/NNN-*.md`: specs written by the architect (Claude)\n' +
      '- `tasks/NNN-*.json`: task status and run history\n' +
      '- `reports/NNN-*.md`: reports written by the implementer (Antigravity)\n' +
      '- `runs/`: raw run output and logs (safe to delete)\n');
  }
  return p;
}

function resolveProject(projectDir) {
  const dir = path.resolve(projectDir || process.cwd());
  if (!fs.existsSync(dir) || !fs.statSync(dir).isDirectory()) {
    throw new Error(`project_dir does not exist or is not a folder: ${dir}`);
  }
  return dir;
}

// ---------- json helpers ----------

function readJson(file, fallback = null) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return fallback; }
}

function writeJson(file, data) {
  const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(data, null, 2));
  fs.renameSync(tmp, file);
}

function readText(file) {
  try { return fs.readFileSync(file, 'utf8'); } catch { return null; }
}

// ---------- timeline (live feed read by the console) ----------

function timelineFile(projectDir) { return path.join(paths(projectDir).root, 'timeline.ndjson'); }

function appendTimeline(projectDir, ev) {
  try {
    fs.mkdirSync(paths(projectDir).root, { recursive: true });
    fs.appendFileSync(timelineFile(projectDir), `${JSON.stringify({ ts: new Date().toISOString(), ...ev })}\n`);
  } catch { /* the feed is best effort; never break a run over it */ }
}

const MAX_PARAM_CHARS = 600;
function trimParams(params) {
  if (!params || typeof params !== 'object') return undefined;
  const out = {};
  for (const [k, v] of Object.entries(params)) {
    const s = typeof v === 'string' ? v : JSON.stringify(v);
    out[k] = s && s.length > MAX_PARAM_CHARS ? `${s.slice(0, MAX_PARAM_CHARS)}…` : v;
  }
  return out;
}

// Turn one `agy --output-format stream-json` line into a compact timeline event.
function streamToTimeline(e) {
  if (e.event === 'init') {
    return { kind: 'init', conversation_id: e.conversation_id, permission_mode: e.init?.permission_mode };
  }
  if (e.event === 'step_update') {
    const s = e.step_update || {};
    const base = { step: s.step_index, state: s.state, duration: s.duration_seconds, usage: s.usage };
    if (s.step_type === 'user_input') return null;
    if (s.step_type === 'agent_response') {
      return s.text_delta ? { kind: 'text', ...base, text: s.text_delta } : { kind: 'thinking', ...base };
    }
    if (s.step_type === 'tool') {
      return { kind: 'tool', ...base, tool: s.tool_name || s.tool_info?.name, params: trimParams(s.tool_info?.parameters) };
    }
    return { kind: 'step', ...base, step_type: s.step_type };
  }
  if (e.event === 'result') {
    const r = e.result || {};
    return {
      kind: 'result', status: r.status, response: r.response, usage: r.usage,
      duration: r.duration_seconds, denied: r.denied_actions, error: r.error,
    };
  }
  return { kind: 'raw', event: e.event };
}

// ---------- per-project agent settings (set by the user in the console) ----------

const MODES = ['accept-edits', 'auto', 'plan'];

function configFile(projectDir) { return path.join(paths(projectDir).root, 'config.json'); }

function readConfig(projectDir) { return readJson(configFile(projectDir), {}) || {}; }

function writeConfig(projectDir, input) {
  const cfg = {};
  if (typeof input.model === 'string' && /^[\w.:-]{1,80}$/.test(input.model)) cfg.model = input.model;
  if (MODES.includes(input.mode)) cfg.mode = input.mode;
  if (typeof input.allow_commands === 'boolean') cfg.allow_commands = input.allow_commands;
  const t = Number(input.timeout_minutes);
  if (Number.isFinite(t) && t >= 1) cfg.timeout_minutes = Math.min(Math.round(t), 240);
  cfg.updated_at = new Date().toISOString();
  ensureDirs(projectDir);
  writeJson(configFile(projectDir), cfg);
  appendTimeline(projectDir, { actor: 'user', kind: 'config', config: cfg });
  return cfg;
}

// ---------- tasks ----------

function slugify(s) {
  return String(s).toLowerCase().normalize('NFKD').replace(/[^\w\s-]/g, '')
    .trim().replace(/[\s_]+/g, '-').replace(/-+/g, '-').slice(0, 40) || 'task';
}

function listTaskIds(projectDir) {
  const dir = paths(projectDir).tasks;
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir).filter((f) => /^\d{3,}-.*\.json$/.test(f))
    .map((f) => f.replace(/\.json$/, '')).sort();
}

function nextTaskId(projectDir, title) {
  const ids = listTaskIds(projectDir);
  const max = ids.reduce((m, id) => Math.max(m, parseInt(id, 10) || 0), 0);
  return `${String(max + 1).padStart(3, '0')}-${slugify(title)}`;
}

function resolveTaskId(projectDir, taskId) {
  const ids = listTaskIds(projectDir);
  if (ids.includes(taskId)) return taskId;
  // Allow "3", "003" or a prefix.
  const n = parseInt(taskId, 10);
  const match = ids.filter((id) => (Number.isFinite(n) && parseInt(id, 10) === n) || id.startsWith(taskId));
  if (match.length === 1) return match[0];
  if (match.length > 1) throw new Error(`Ambiguous task_id "${taskId}": ${match.join(', ')}`);
  throw new Error(`Unknown task_id "${taskId}" in ${projectDir}`);
}

function loadMeta(projectDir, taskId) {
  const meta = readJson(paths(projectDir, taskId).meta);
  if (!meta) throw new Error(`Task metadata missing for ${taskId}`);
  // A worker records its pid as soon as it starts. One that never started within 30s
  // (spawn failed, node missing) would otherwise leave the task "running" forever.
  const lastRun = meta.runs[meta.runs.length - 1];
  if (meta.status === 'running' && !meta.worker_pid && lastRun && Date.now() - new Date(lastRun.started_at).getTime() > 30000
      && !fs.existsSync(path.join(paths(projectDir).runs, `${taskId}.run${lastRun.n}.json`))) {
    meta.status = 'failed';
    Object.assign(lastRun, { status: 'failed', error: 'The worker process did not start.' });
    writeJson(paths(projectDir, taskId).meta, meta);
    return meta;
  }
  // A run whose worker died without finishing is marked failed.
  if (meta.status === 'running' && meta.worker_pid && !isAlive(meta.worker_pid)) {
    const run = meta.runs[meta.runs.length - 1];
    const result = run && readJson(path.join(paths(projectDir).runs, `${taskId}.run${run.n}.json`));
    if (!result) {
      meta.status = 'failed';
      if (run) { run.status = 'failed'; run.error = 'Worker process exited without a result.'; }
      writeJson(paths(projectDir, taskId).meta, meta);
    }
  }
  return meta;
}

function isAlive(pid) {
  try { process.kill(pid, 0); return true; } catch (e) { return e.code === 'EPERM'; }
}

// ---------- prompts ----------

function firstPrompt(taskId, agent) {
  const spec = `${BRIDGE_DIR}/tasks/${taskId}.md`;
  const report = `${BRIDGE_DIR}/reports/${taskId}.md`;
  return [
    agent
      ? `You are the ${agent} on this project's engineering team. The architect has written a task spec for you. Other agents may be working on other files at the same time: stay within your task's files.`
      : 'You are the implementation engineer on this project. The architect has written a task spec for you.',
    `1. Read the full spec at \`${spec}\` before doing anything else.`,
    '2. Implement it exactly, in this project. Stay inside its scope; do not refactor unrelated code.',
    '3. If it lists acceptance checks (tests, build, lint), run them and fix failures before finishing.',
    '4. If something is ambiguous, choose the simplest reasonable option and record it as an assumption.',
    `5. Never edit files inside \`${BRIDGE_DIR}/tasks/\`.`,
    `6. When done, write a report to \`${report}\` with these sections:`,
    '   ## Summary, ## Files changed, ## Commands run and results, ## Assumptions and deviations, ## Open questions',
    '7. Finish with a short plain-text summary of what you did.',
  ].join('\n');
}

function followupPrompt(taskId, n) {
  const spec = `${BRIDGE_DIR}/tasks/${taskId}.md`;
  const fu = `${BRIDGE_DIR}/tasks/${taskId}.followup-${n}.md`;
  const report = `${BRIDGE_DIR}/reports/${taskId}.md`;
  return [
    `The architect reviewed your work on task ${taskId} and sent follow-up instructions.`,
    `1. Read \`${fu}\` (the original spec is still at \`${spec}\`).`,
    '2. Apply the follow-up exactly, then rerun the relevant checks.',
    `3. Append a section "## Follow-up ${n}" to \`${report}\` covering what changed, commands run, and open questions.`,
    '4. Finish with a short plain-text summary.',
  ].join('\n');
}

// ---------- snapshot / diff ----------

function snapshot(root) {
  const out = new Map();
  const stack = [root];
  while (stack.length && out.size < MAX_SNAPSHOT_FILES) {
    const dir = stack.pop();
    let entries;
    try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { continue; }
    for (const e of entries) {
      const full = path.join(dir, e.name);
      if (e.isDirectory()) { if (!SKIP_DIRS.has(e.name)) stack.push(full); continue; }
      if (!e.isFile()) continue;
      try {
        const st = fs.statSync(full);
        out.set(path.relative(root, full).split(path.sep).join('/'), `${st.size}:${st.mtimeMs}`);
      } catch { /* vanished */ }
    }
  }
  return out;
}

function diffSnapshots(before, after) {
  const added = [], modified = [], deleted = [];
  for (const [f, sig] of after) {
    if (!before.has(f)) added.push(f);
    else if (before.get(f) !== sig) modified.push(f);
  }
  for (const f of before.keys()) if (!after.has(f)) deleted.push(f);
  return { added: added.sort(), modified: modified.sort(), deleted: deleted.sort() };
}

// ---------- worker (runs detached, one per run) ----------

async function runWorker(projectDir, taskId, runN) {
  const p = paths(projectDir, taskId);
  const resultFile = path.join(p.runs, `${taskId}.run${runN}.json`);
  const logFile = path.join(p.runs, `${taskId}.run${runN}.log`);
  const meta = readJson(p.meta);
  const run = meta && meta.runs.find((r) => r.n === runN);
  if (!run) throw new Error(`Run ${runN} of ${taskId} not found in its task file`);
  // From here on this worker is the only writer of the task file: record our pid.
  meta.worker_pid = process.pid;
  writeJson(p.meta, meta);
  const started = Date.now();
  const finish = (result) => {
    writeJson(resultFile, result);
    const m = readJson(p.meta);
    const r = m.runs.find((x) => x.n === runN);
    Object.assign(r, {
      status: result.status, finished_at: new Date().toISOString(),
      duration_seconds: result.duration_seconds, changes: result.changes, error: result.error || undefined,
    });
    m.status = result.status === 'done' ? 'awaiting_review' : result.status;
    if (result.conversation_id) m.conversation_id = result.conversation_id;
    delete m.worker_pid; delete m.agy_pid;
    m.updated_at = new Date().toISOString();
    writeJson(p.meta, m);
  };

  let agy;
  try { agy = findAgy(); } catch (e) {
    return finish({ status: 'failed', error: e.message, duration_seconds: 0 });
  }

  const args = ['-p', run.prompt, '--output-format', 'stream-json', '--print-timeout', `${run.timeout_minutes * 60}s`];
  if (run.model) args.push('--model', run.model);
  if (run.mode) args.push('--mode', run.mode);
  if (run.skip_permissions) args.push('--dangerously-skip-permissions');
  if (run.conversation_id) args.push('--conversation', run.conversation_id);

  const before = snapshot(projectDir);
  const log = fs.openSync(logFile, 'a');
  fs.writeSync(log, `[${new Date().toISOString()}] ${agy} ${args.map((a) => JSON.stringify(a)).join(' ')}\n`);

  // AGY_PATH may point at a .js file (used by the test suite's fake agy).
  const [cmd, cmdArgs] = agy.endsWith('.js') ? [process.execPath, [agy, ...args]] : [agy, args];
  const child = spawn(cmd, cmdArgs, { cwd: projectDir, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
  const m0 = readJson(p.meta); m0.agy_pid = child.pid; writeJson(p.meta, m0);

  const tl = { actor: 'antigravity', task: taskId, run: runN };
  appendTimeline(projectDir, { ...tl, kind: 'run_start', model: run.model || 'default', agent: meta.agent, mode: run.mode, allow_commands: run.skip_permissions });

  // Files this agent itself wrote or edited. With several agents in one folder, the
  // before/after diff also catches the others' files, so changes are narrowed to these.
  const touched = new Set();
  let streamed = false;
  // The agent may report a file by its real path while the project was opened through
  // a symlink or junction (macOS: /var -> /private/var), or the other way round, so
  // match against both forms of the project root.
  let realRoot = projectDir;
  try { realRoot = fs.realpathSync(projectDir); } catch { /* keep as is */ }
  const toRel = (abs) => {
    for (const root of [projectDir, realRoot]) {
      const r = path.relative(root, abs);
      if (r && !r.startsWith('..') && !path.isAbsolute(r)) return r.split(path.sep).join('/');
    }
    return null;
  };
  const noteTool = (ev) => {
    if (ev.kind !== 'tool' || !ev.params) return;
    if (!/write|edit|replace|create|sed_file/.test(ev.tool || '')) return;
    const raw = ev.params.Path || ev.params.AbsolutePath || ev.params.TargetFile || ev.params.File || ev.params.FilePath;
    if (typeof raw !== 'string') return;
    const abs = path.resolve(projectDir, raw.replace(/…$/, ''));
    let rel = toRel(abs);
    if (!rel) { try { rel = toRel(fs.realpathSync(abs)); } catch { /* file gone */ } }
    if (rel) touched.add(rel);
  };

  // Stream events line by line: each one goes to the live timeline as it arrives.
  let stdout = '';
  let pending = '';
  let parsed = null;
  const onLine = (line) => {
    const t = line.trim();
    if (!t.startsWith('{')) return;
    let e; try { e = JSON.parse(t); } catch { return; }
    if (e.event) {
      streamed = true;
      if (e.event === 'result') parsed = e.result;
      const ev = streamToTimeline(e);
      if (ev) { noteTool({ ...ev, params: e.step_update?.tool_info?.parameters }); appendTimeline(projectDir, { ...tl, ...ev }); }
    } else if (e.status) {
      parsed = e; // plain `--output-format json` result (older agy builds, test stand-in)
    }
  };
  child.stdout.on('data', (d) => {
    stdout += d; pending += d;
    let i;
    while ((i = pending.indexOf('\n')) >= 0) { onLine(pending.slice(0, i)); pending = pending.slice(i + 1); }
  });
  child.stderr.on('data', (d) => {
    fs.writeSync(log, d);
    appendTimeline(projectDir, { ...tl, kind: 'stderr', text: String(d).slice(0, 2000) });
  });

  const code = await new Promise((resolve) => {
    child.on('error', (e) => { fs.writeSync(log, `spawn error: ${e.message}\n`); resolve(-1); });
    child.on('close', resolve);
  });
  if (pending) onLine(pending);
  fs.writeSync(log, `\n[exit ${code}]\nSTDOUT:\n${stdout}\n`);
  fs.closeSync(log);

  let changes = diffSnapshots(before, snapshot(projectDir));
  if (streamed) {
    const mine = (f) => touched.has(f) || f.startsWith(`${BRIDGE_DIR}/`);
    changes = { added: changes.added.filter(mine), modified: changes.modified.filter(mine), deleted: changes.deleted.filter(mine) };
  }
  const ok = parsed && String(parsed.status).toUpperCase() === 'SUCCESS';
  const cancelled = readJson(p.meta)?.cancel_requested;
  const status = cancelled ? 'cancelled' : ok ? 'done' : 'failed';
  const error = ok ? undefined : (parsed?.error || `agy exited with code ${code}; see ${path.relative(projectDir, logFile)}`);
  // Feed first, status second: anyone who sees the task leave "running" finds the
  // run's end in the timeline already.
  appendTimeline(projectDir, {
    ...tl, kind: 'run_end', status, changes, error,
    duration: Math.round((Date.now() - started) / 1000), denied: parsed?.denied_actions,
  });
  finish({
    status,
    exit_code: code,
    agy_status: parsed?.status ?? null,
    conversation_id: parsed?.conversation_id ?? run.conversation_id ?? null,
    response: parsed?.response ?? (parsed ? null : stdout.slice(-4000)),
    usage: parsed?.usage ?? null,
    denied_actions: parsed?.denied_actions ?? undefined,
    duration_seconds: Math.round((Date.now() - started) / 1000),
    changes,
    error,
  });
}

// ---------- public operations ----------

const DEFAULT_TIMEOUT_MIN = 30;

function startRun(projectDir, taskId, opts, kind) {
  const p = paths(projectDir, taskId);
  const meta = readJson(p.meta);
  const n = meta.runs.length + 1;
  if (kind === 'followup') {
    fs.writeFileSync(path.join(p.tasks, `${taskId}.followup-${n}.md`),
      `# Follow-up ${n} for ${taskId}\n\n${opts.message.trim()}\n`);
  }
  // Settings the user chose in the console win over what Claude asked for.
  // The model is always explicit: user setting, Claude's choice, the env default,
  // or (for a follow-up) the model the task already ran with.
  const cfg = readConfig(projectDir);
  const lastModel = [...meta.runs].reverse().find((r) => r.model)?.model;
  const model = cfg.model || opts.model || process.env.AGY_DEFAULT_MODEL || (kind === 'followup' ? lastModel : undefined);
  if (!model) {
    throw new Error('A model is required. Pass `model` with an id from antigravity_models (for example gemini-4-neon-high for code, gemini-3.8-flash-medium for docs), or let the user pick one in the Live Console.');
  }
  const run = {
    n, kind,
    prompt: kind === 'followup' ? followupPrompt(taskId, n) : firstPrompt(taskId, meta.agent),
    model,
    mode: cfg.mode || opts.mode || process.env.AGY_DEFAULT_MODE || 'accept-edits',
    skip_permissions: typeof cfg.allow_commands === 'boolean' ? cfg.allow_commands : Boolean(opts.skip_permissions),
    timeout_minutes: Math.min(Math.max(Number(cfg.timeout_minutes || opts.timeout_minutes) || DEFAULT_TIMEOUT_MIN, 1), 240),
    settings_from: Object.keys(cfg).some((k) => k !== 'updated_at') ? 'user' : 'claude',
    conversation_id: kind === 'followup' ? meta.conversation_id : undefined,
    status: 'running',
    started_at: new Date().toISOString(),
  };
  if (kind === 'followup' && !run.conversation_id) {
    throw new Error(`Task ${taskId} has no Antigravity conversation to continue (its first run never succeeded). Dispatch a new task instead.`);
  }
  meta.runs.push(run);
  meta.status = 'running';
  delete meta.cancel_requested;
  delete meta.worker_pid; delete meta.agy_pid;
  meta.updated_at = run.started_at;

  // Write the run to disk BEFORE starting the worker, and never after: the worker reads
  // its run from this file as soon as it starts, and from then on it is the only writer
  // (it records its own pid). Writing after the spawn raced with a fast worker, which
  // could miss its run and crash, or have its final result overwritten.
  writeJson(p.meta, meta);
  const worker = spawn(process.execPath, [path.join(__dirname, 'index.js'), '--worker', projectDir, taskId, String(n)], {
    detached: true, windowsHide: true, stdio: 'ignore',
  });
  worker.unref();
  return n;
}

function dispatch(opts) {
  const projectDir = resolveProject(opts.project_dir);
  if (!opts.title || !opts.spec) throw new Error('title and spec are required');
  ensureDirs(projectDir);
  // Check the model before writing anything, so a refused dispatch leaves no half-made task.
  if (!readConfig(projectDir).model && !opts.model && !process.env.AGY_DEFAULT_MODEL) {
    throw new Error('A model is required. Pass `model` with an id from antigravity_models (for example gemini-4-neon-high for code, gemini-3.8-flash-medium for docs), or let the user pick one in the Live Console.');
  }
  const taskId = nextTaskId(projectDir, opts.title);
  const p = paths(projectDir, taskId);
  const now = new Date().toISOString();
  const agent = typeof opts.agent === 'string' && opts.agent.trim() ? opts.agent.trim().slice(0, 40) : undefined;
  fs.writeFileSync(p.spec, `# ${opts.title}\n\n${opts.spec.trim()}\n`);
  writeJson(p.meta, { id: taskId, title: opts.title, agent, status: 'created', created_at: now, updated_at: now, runs: [] });
  registerProject(projectDir);
  appendTimeline(projectDir, { actor: 'claude', kind: 'spec', task: taskId, title: opts.title, agent, text: opts.spec.trim() });
  const n = startRun(projectDir, taskId, opts, 'initial');
  return { projectDir, taskId, run: n };
}

function followup(opts) {
  const projectDir = resolveProject(opts.project_dir);
  if (!opts.message) throw new Error('message is required');
  const taskId = resolveTaskId(projectDir, String(opts.task_id));
  const meta = loadMeta(projectDir, taskId);
  if (meta.status === 'running') throw new Error(`Task ${taskId} is still running; wait for it or cancel it first.`);
  if (!meta.conversation_id) {
    throw new Error(`Task ${taskId} has no Antigravity conversation to continue (its first run never succeeded). Dispatch a new task instead.`);
  }
  registerProject(projectDir);
  appendTimeline(projectDir, { actor: 'claude', kind: 'followup', task: taskId, text: String(opts.message).trim() });
  const n = startRun(projectDir, taskId, opts, 'followup');
  return { projectDir, taskId, run: n };
}

async function waitFor(projectDir, taskId, waitSeconds) {
  const deadline = Date.now() + Math.max(0, waitSeconds) * 1000;
  for (;;) {
    const meta = loadMeta(projectDir, taskId);
    if (meta.status !== 'running' || Date.now() >= deadline) return meta;
    await new Promise((r) => setTimeout(r, 1500));
  }
}

function taskView(projectDir, taskId, { full = true } = {}) {
  const p = paths(projectDir, taskId);
  const meta = loadMeta(projectDir, taskId);
  const last = meta.runs[meta.runs.length - 1];
  const result = last ? readJson(path.join(p.runs, `${taskId}.run${last.n}.json`)) : null;
  const view = {
    task_id: taskId, title: meta.title, agent: meta.agent || null, status: meta.status,
    conversation_id: meta.conversation_id || null,
    runs: meta.runs.map((r) => ({
      n: r.n, kind: r.kind, status: r.status, model: r.model || 'default', mode: r.mode,
      started_at: r.started_at, duration_seconds: r.duration_seconds, error: r.error,
    })),
    last_run: result ? {
      status: result.status, response: result.response, error: result.error,
      changes: result.changes, usage: result.usage, denied_actions: result.denied_actions,
    } : last && last.error && last.status !== 'running' ? {
      // No result file: the worker died or never started. Report why, with the log to read.
      status: last.status,
      error: `${last.error} See ${path.relative(projectDir, path.join(p.runs, `${taskId}.run${last.n}.log`))}`,
    } : null,
    files: {
      spec: path.relative(projectDir, p.spec),
      report: fs.existsSync(p.report) ? path.relative(projectDir, p.report) : null,
    },
  };
  if (full) view.report = readText(p.report);
  return view;
}

function listTasks(projectDir) {
  projectDir = resolveProject(projectDir);
  return listTaskIds(projectDir).map((id) => {
    const m = loadMeta(projectDir, id);
    return { task_id: id, title: m.title, status: m.status, runs: m.runs.length, updated_at: m.updated_at };
  });
}

function cancel(projectDir, taskId, by = 'claude') {
  const p = paths(projectDir, taskId);
  const meta = loadMeta(projectDir, taskId);
  if (meta.status !== 'running') return `Task ${taskId} is not running (status: ${meta.status}).`;
  meta.cancel_requested = true;
  writeJson(p.meta, meta);
  appendTimeline(projectDir, { actor: by, kind: 'cancel', task: taskId });
  for (const pid of [meta.agy_pid, meta.worker_pid].filter(Boolean)) {
    if (process.platform === 'win32') spawnSync('taskkill', ['/PID', String(pid), '/T', '/F'], { windowsHide: true });
    else { try { process.kill(pid, 'SIGTERM'); } catch { /* gone */ } }
  }
  // If the worker was killed before it could record the result, record it here.
  const m = readJson(p.meta);
  if (m.status === 'running' && !isAlive(m.worker_pid)) {
    m.status = 'cancelled';
    const r = m.runs[m.runs.length - 1]; if (r) r.status = 'cancelled';
    delete m.worker_pid; delete m.agy_pid;
    writeJson(p.meta, m);
  }
  return `Cancel sent to task ${taskId}.`;
}

function setStatus(projectDir, taskId, status, note) {
  const p = paths(projectDir, taskId);
  const meta = loadMeta(projectDir, taskId);
  if (meta.status === 'running') throw new Error(`Task ${taskId} is running; cancel it first.`);
  meta.status = status;
  if (note) (meta.notes ||= []).push({ at: new Date().toISOString(), status, note });
  meta.updated_at = new Date().toISOString();
  writeJson(p.meta, meta);
  appendTimeline(projectDir, { actor: 'claude', kind: 'review', task: taskId, verdict: status, text: note || '' });
  return meta;
}

// ---------- project registry (lets the console list every bridged project) ----------

function registryFile() {
  return process.env.AGB_REGISTRY || path.join(os.homedir(), '.antigravity-bridged', 'projects.json');
}

function listProjects() {
  const list = readJson(registryFile(), []);
  return (Array.isArray(list) ? list : []).filter((x) => x && x.dir && fs.existsSync(path.join(x.dir, BRIDGE_DIR)));
}

function registerProject(projectDir) {
  try {
    const file = registryFile();
    fs.mkdirSync(path.dirname(file), { recursive: true });
    const list = (readJson(file, []) || []).filter((x) => x && x.dir && path.resolve(x.dir) !== projectDir);
    list.unshift({ dir: projectDir, name: path.basename(projectDir), last_used: new Date().toISOString() });
    writeJson(file, list.slice(0, 50));
  } catch { /* registry is a convenience */ }
}

function listModels() {
  const agy = findAgy();
  const [cmd, args] = agy.endsWith('.js') ? [process.execPath, [agy, 'models']] : [agy, ['models']];
  const r = spawnSync(cmd, args, { encoding: 'utf8', windowsHide: true, timeout: 60000 });
  return (r.stdout || r.stderr || '').trim();
}

module.exports = {
  resolveProject, resolveTaskId, dispatch, followup, waitFor, taskView, listTasks,
  cancel, setStatus, listModels, runWorker, findAgy,
  paths, readJson, readText, loadMeta, listTaskIds, timelineFile, appendTimeline,
  readConfig, writeConfig, listProjects, registerProject, streamToTimeline, BRIDGE_DIR, SKIP_DIRS,
};
