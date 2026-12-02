'use strict';
// Benchmark runner: runs the 12 tasks in bench/tasks.js through the bridge, as users
// run them, and records how a model does.
//
//   node bench/run.js --model ollama:qwen3.5:9b [--only 01,05] [--followups 2] [--keep] [--submit]
//
// For each task: copy the fixture to a fresh folder, dispatch the spec with the task's
// agent role, run the acceptance check, and, when it fails, send up to --followups
// follow-ups with the check's message (the way Claude sends concrete fixes). Results go
// to bench/results/<model>__<hardware>.json and .md (a run with --only to a .partial
// file, which the leaderboard leaves out), and bench/LEADERBOARD.md is rebuilt.
// --submit prints a link that proposes the result for the public leaderboard.

const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const args = process.argv.slice(2);
const opt = (name, dflt) => { const i = args.indexOf(`--${name}`); return i >= 0 ? args[i + 1] : dflt; };
const model = opt('model');
if (!model) { console.error('Usage: node bench/run.js --model <id> [--only 01,05] [--followups 2] [--keep] [--submit]'); process.exit(2); }
const maxFollowups = Number(opt('followups', 2));
const only = (opt('only', '') || '').split(',').filter(Boolean);
const keep = args.includes('--keep');
const submit = args.includes('--submit');
const timeoutMinutes = Number(opt('timeout', 15));

// Keep the bench out of the user's console and project list.
const work = fs.mkdtempSync(path.join(os.tmpdir(), 'agb-bench-'));
process.env.AGB_NO_CONSOLE = '1';
process.env.AGB_REGISTRY = path.join(work, 'registry.json');

const bridge = require('../server/bridge');
const tasks = require('./tasks').filter((t) => !only.length || only.some((o) => t.id.startsWith(o)));

function check(t, dir) {
  const r = spawnSync(process.execPath, [path.join(__dirname, 'check.js'), t.id, dir], { encoding: 'utf8', timeout: 120000, windowsHide: true });
  return { pass: r.status === 0, message: (r.stdout || r.stderr || '').trim().slice(0, 1500) };
}

function toolErrors(dir, taskId) {
  try {
    return fs.readFileSync(path.join(dir, '.bridge', 'timeline.ndjson'), 'utf8').trim().split('\n')
      .map((l) => JSON.parse(l)).filter((e) => e.task === taskId && e.kind === 'tool' && e.state === 'ERROR').length;
  } catch { return 0; }
}

function hardware() {
  const gpu = spawnSync('nvidia-smi', ['--query-gpu=name,memory.total', '--format=csv,noheader'], { encoding: 'utf8', windowsHide: true });
  const g = gpu.status === 0 ? gpu.stdout.trim().split('\n')[0] : null;
  return `${g ? `${g}, ` : ''}${os.cpus()[0]?.model?.trim() || 'CPU'}, ${Math.round(os.totalmem() / 2 ** 30)} GB RAM, ${os.platform()}`;
}

(async () => {
  const started = new Date();
  const results = [];
  console.log(`Benchmark: ${tasks.length} tasks on ${model}, up to ${maxFollowups} follow-ups each\n`);
  for (const t of tasks) {
    const dir = path.join(work, t.id);
    fs.mkdirSync(dir, { recursive: true });
    for (const [f, text] of Object.entries(t.fixture)) {
      fs.mkdirSync(path.dirname(path.join(dir, f)), { recursive: true });
      fs.writeFileSync(path.join(dir, f), text);
    }
    const t0 = Date.now();
    const row = { id: t.id, title: t.title, pass_first: false, pass: false, followups: 0, tool_errors: 0, seconds: 0, status: null, note: null };
    try {
      const { taskId } = bridge.dispatch({ project_dir: dir, title: t.title, agent: t.agent, model, spec: t.spec, timeout_minutes: timeoutMinutes });
      let meta = await bridge.waitFor(dir, taskId, timeoutMinutes * 60 + 30);
      let c = check(t, dir);
      row.pass_first = c.pass;
      while (!c.pass && row.followups < maxFollowups && meta.status === 'awaiting_review') {
        row.followups++;
        bridge.setStatus(dir, taskId, 'changes_requested', c.message);
        bridge.followup({ project_dir: dir, task_id: taskId, message: `The acceptance check failed:\n\n${c.message}\n\nFix this. Keep everything else the spec asks for.` });
        meta = await bridge.waitFor(dir, taskId, timeoutMinutes * 60 + 30);
        c = check(t, dir);
      }
      row.pass = c.pass;
      row.status = meta.status;
      row.note = c.pass ? null : (meta.status === 'awaiting_review' ? c.message : bridge.taskView(dir, taskId).last_run?.error || meta.status);
      row.tool_errors = toolErrors(dir, taskId);
    } catch (e) {
      row.note = e.message;
    }
    row.seconds = Math.round((Date.now() - t0) / 1000);
    results.push(row);
    console.log(`${row.pass ? 'PASS' : 'FAIL'}  ${t.id.padEnd(24)} first try: ${row.pass_first ? 'yes' : 'no '}  follow-ups: ${row.followups}  tool errors: ${row.tool_errors}  ${row.seconds}s${row.note ? `\n      ${row.note.split('\n')[0].slice(0, 160)}` : ''}`);
  }

  const n = results.length;
  const sum = {
    model, date: started.toISOString().slice(0, 10), hardware: hardware(), tasks: n, max_followups: maxFollowups,
    pass_first: results.filter((r) => r.pass_first).length,
    pass: results.filter((r) => r.pass).length,
    followups: results.reduce((a, r) => a + r.followups, 0),
    tool_errors: results.reduce((a, r) => a + r.tool_errors, 0),
    median_seconds: results.map((r) => r.seconds).sort((a, b) => a - b)[Math.floor(n / 2)] || 0,
    total_minutes: Math.round(results.reduce((a, r) => a + r.seconds, 0) / 60),
  };
  const outDir = path.join(__dirname, 'results');
  fs.mkdirSync(outDir, { recursive: true });
  // One file per model and machine, so results from other hardware never overwrite these.
  const slug = (x) => x.toLowerCase().replace(/nvidia|geforce|radeon|intel\(r\)|core\(tm\)|\(r\)|\(tm\)/g, ' ').replace(/[^a-z0-9.]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 48);
  const hw = slug(sum.hardware.split(',').slice(0, 2).join(' ')) || 'unknown';
  const base = path.join(outDir, `${model.replace(/[^\w.-]+/g, '_')}__${hw}${only.length ? '.partial' : ''}`);
  fs.writeFileSync(`${base}.json`, `${JSON.stringify({ summary: sum, results }, null, 2)}\n`);
  const md = [
    `# ${model}`, '',
    `${sum.date}, ${sum.hardware}. Up to ${maxFollowups} follow-ups per task.`, '',
    `Passed first try: **${sum.pass_first}/${n}**. Passed within follow-ups: **${sum.pass}/${n}**. Median time per task: ${sum.median_seconds} s.`, '',
    '| Task | First try | Passed | Follow-ups | Tool errors | Time |',
    '| --- | --- | --- | --- | --- | --- |',
    ...results.map((r) => `| ${r.id} ${r.title} | ${r.pass_first ? 'yes' : 'no'} | ${r.pass ? 'yes' : 'no'} | ${r.followups} | ${r.tool_errors} | ${r.seconds} s |`),
    '',
  ].join('\n');
  fs.writeFileSync(`${base}.md`, md);
  console.log(`\nPassed first try ${sum.pass_first}/${n}, within follow-ups ${sum.pass}/${n}. Results: ${path.relative(process.cwd(), base)}.md`);
  if (!only.length) {
    require('./leaderboard').build();
    console.log(`Leaderboard updated: ${path.relative(process.cwd(), path.join(__dirname, 'LEADERBOARD.md'))}`);
    // A link that proposes this result on GitHub (a fork and a pull request for anyone
    // without write access). Only the summary and per-task numbers: no code, no paths.
    const compact = { summary: sum, results: results.map(({ note, ...r }) => r) };
    const link = `https://github.com/Saifi-DEV-Ux/arcwright/new/main/bench/results?${new URLSearchParams({ filename: path.basename(`${base}.json`), value: `${JSON.stringify(compact, null, 1)}\n` })}`;
    if (submit) console.log(`\nTo add this result to the public leaderboard, open this link and press "Propose new file" (it includes your GPU, CPU, RAM and OS as shown above):\n${link}`);
    else console.log('To add it to the public leaderboard, run again with --submit for a ready-made pull-request link.');
  }
  if (!keep) fs.rmSync(work, { recursive: true, force: true }); else console.log(`Projects kept in ${work}`);
})().catch((e) => { console.error(e); process.exit(1); });
