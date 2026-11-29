'use strict';
// End-to-end test: drives the MCP server over stdio like Claude Code does.
//   node test/smoke.js          uses a fake agy (fast, no quota)
//   node test/smoke.js --live   uses the real Antigravity CLI (spends a little quota)
const { spawn } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');
const assert = require('assert');

const live = process.argv.includes('--live');
const server = path.join(__dirname, '..', 'server', 'index.js');
const project = fs.mkdtempSync(path.join(os.tmpdir(), 'agb-test-'));

function startServer(extraEnv = {}) {
  const env = { ...process.env, ...extraEnv };
  if (!live) env.AGY_PATH = path.join(__dirname, 'fake-agy.js');
  const proc = spawn(process.execPath, [server], { env, stdio: ['pipe', 'pipe', 'inherit'] });
  let buf = ''; let nextId = 1; const pending = new Map();
  proc.stdout.on('data', (d) => {
    buf += d;
    let i;
    while ((i = buf.indexOf('\n')) >= 0) {
      const msg = JSON.parse(buf.slice(0, i)); buf = buf.slice(i + 1);
      pending.get(msg.id)?.(msg); pending.delete(msg.id);
    }
  });
  const rpc = (method, params) => new Promise((resolve) => {
    const id = nextId++; pending.set(id, resolve);
    proc.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id, method, params })}\n`);
  });
  const call = async (name, args) => {
    const r = await rpc('tools/call', { name, arguments: { project_dir: project, ...args } });
    return { text: r.result.content[0].text, isError: Boolean(r.result.isError) };
  };
  return { proc, rpc, call };
}

const step = (m) => console.log(`- ${m}`);

(async () => {
  const s = startServer();
  try {
    const init = await s.rpc('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'test', version: '0' } });
    assert.equal(init.result.serverInfo.name, 'antigravity-bridged');
    step('initialize');

    const list = await s.rpc('tools/list', {});
    const names = list.result.tools.map((t) => t.name);
    for (const n of ['antigravity_dispatch', 'antigravity_followup', 'antigravity_wait', 'antigravity_get_task',
      'antigravity_list_tasks', 'antigravity_review', 'antigravity_cancel', 'antigravity_models']) assert(names.includes(n), n);
    step(`tools/list (${names.length} tools)`);

    const spec = live
      ? 'Create a file named app.txt containing the single word hello. Do not create or change anything else except the report.'
      : 'Create app.txt with hello.';
    let r = await s.call('antigravity_dispatch', { title: 'Create app file', spec, wait_seconds: live ? 600 : 60, timeout_minutes: 10 });
    assert(!r.isError, r.text);
    assert.match(r.text, /Status: awaiting_review/, r.text);
    assert.match(r.text, /\+ app\.txt/, r.text);
    assert.match(r.text, /REPORT/, r.text);
    assert(fs.existsSync(path.join(project, '.bridge', 'tasks', '001-create-app-file.md')));
    step('dispatch: task ran, changes detected, report returned');

    r = await s.call('antigravity_review', { task_id: '1', verdict: 'changes_requested', note: 'add a line' });
    assert.match(r.text, /changes_requested/);
    r = await s.call('antigravity_followup', { task_id: '1', message: 'Append a second line with the word fixed to app.txt.', wait_seconds: live ? 600 : 60 });
    assert(!r.isError, r.text);
    assert.match(r.text, /Status: awaiting_review/, r.text);
    assert.match(r.text, /~ app\.txt/, r.text);
    step('review + followup continue the same conversation');

    r = await s.call('antigravity_review', { task_id: '001-create-app-file', verdict: 'approved' });
    r = await s.call('antigravity_list_tasks', {});
    assert.match(r.text, /001-create-app-file\s+\[approved\]\s+runs:2/, r.text);
    step('list_tasks shows approved task with 2 runs');

    if (!live) {
      const meta = JSON.parse(fs.readFileSync(path.join(project, '.bridge', 'tasks', '001-create-app-file.json'), 'utf8'));
      assert.equal(meta.runs[1].conversation_id, 'fake-conv-1');
      step('followup passed --conversation');

      r = await s.call('antigravity_models', {});
      assert.match(r.text, /fake-model/);
      step('models');
    }

    r = await s.call('antigravity_get_task', { task_id: '999' });
    assert(r.isError && /Unknown task_id/.test(r.text));
    step('unknown task gives a clean error');
  } finally { s.proc.kill(); }

  if (!live) {
    // Background behaviour: wait_seconds 0 returns "running", antigravity_wait collects it.
    const s2 = startServer({ FAKE_AGY_DELAY_MS: '2500' });
    try {
      await s2.rpc('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'test', version: '0' } });
      let r = await s2.call('antigravity_dispatch', { title: 'Slow task', spec: 'x', wait_seconds: 0 });
      assert.match(r.text, /Status: running/, r.text);
      r = await s2.call('antigravity_followup', { task_id: '2', message: 'y' });
      assert(r.isError && /still running/.test(r.text), r.text);
      r = await s2.call('antigravity_wait', { task_id: '2', wait_seconds: 30 });
      assert.match(r.text, /Status: awaiting_review/, r.text);
      step('long task: returns running, then antigravity_wait collects it');
    } finally { s2.proc.kill(); }

    const s3 = startServer({ FAKE_AGY_FAIL: '1' });
    try {
      await s3.rpc('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'test', version: '0' } });
      const r = await s3.call('antigravity_dispatch', { title: 'Broken', spec: 'x', wait_seconds: 30 });
      assert.match(r.text, /Status: failed/, r.text);
      assert.match(r.text, /exited with code 3/, r.text);
      step('failed run is reported with a pointer to the log');
    } finally { s3.proc.kill(); }
  }

  fs.rmSync(project, { recursive: true, force: true });
  console.log(`\nAll ${live ? 'live ' : ''}tests passed.`);
})().catch((e) => { console.error('\nTEST FAILED:', e.message); console.error(`Project left at ${project}`); process.exit(1); });
