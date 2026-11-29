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

const registry = path.join(project, '..', `agb-registry-${process.pid}.json`);

function startServer(extraEnv = {}) {
  const env = { ...process.env, AGB_NO_CONSOLE: '1', AGB_REGISTRY: registry, ...extraEnv };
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

// Live console: serves state and the stream, and refuses cross-site / foreign-host requests.
async function consoleTests() {
  const http = require('http');
  const port = 45000 + (process.pid % 1000);
  const env = { ...process.env, AGB_CONSOLE_PORT: String(port), AGB_REGISTRY: registry, AGY_PATH: path.join(__dirname, 'fake-agy.js') };
  const proc = spawn(process.execPath, [path.join(__dirname, '..', 'server', 'console.js')], { env, stdio: 'ignore' });
  const req = (method, p, { headers = {}, body } = {}) => new Promise((resolve, reject) => {
    const r = http.request({ host: '127.0.0.1', port, path: p, method, headers: { host: `127.0.0.1:${port}`, ...headers } }, (res) => {
      let data = '';
      res.on('data', (d) => { data += d; if (p.startsWith('/api/stream') && data.includes('event: ready')) { res.destroy(); resolve({ code: res.statusCode, data }); } });
      res.on('end', () => resolve({ code: res.statusCode, data }));
      res.on('error', () => resolve({ code: res.statusCode, data }));
    });
    r.on('error', reject);
    if (body) r.write(body);
    r.end();
  });
  try {
    for (let i = 0; i < 25; i++) {
      try { if ((await req('GET', '/api/ping')).code === 200) break; } catch { /* starting */ }
      await new Promise((r) => setTimeout(r, 200));
    }
    const qp = `project=${encodeURIComponent(project)}`;
    let r = await req('GET', `/api/state?${qp}`);
    assert.equal(r.code, 200, r.data);
    assert(JSON.parse(r.data).tasks.length >= 3);
    r = await req('GET', `/api/stream?${qp}`);
    assert.match(r.data, /event: state/); assert.match(r.data, /event: timeline/);
    step('console: state and live stream');

    // History from before the live feed is rebuilt from the task files.
    const tlFile = path.join(project, '.bridge', 'timeline.ndjson');
    const saved = fs.readFileSync(tlFile, 'utf8');
    fs.writeFileSync(tlFile, '');
    r = await req('GET', `/api/stream?${qp}`);
    const first = JSON.parse(r.data.split('event: timeline\ndata: ')[1].split('\n')[0]);
    const kinds = first.map((e) => `${e.actor}:${e.kind}:${e.task}`);
    assert(kinds.includes('claude:spec:001-create-app-file'), kinds.join(','));
    assert(kinds.includes('claude:followup:001-create-app-file'));
    assert(kinds.includes('claude:review:001-create-app-file'));
    assert(kinds.includes('antigravity:run_end:001-create-app-file'));
    assert(first.every((e) => e.from_files));
    fs.writeFileSync(tlFile, saved);
    step('console: older history rebuilt from task files');

    r = await req('GET', `/api/file?${qp}&path=app.txt`);
    assert.match(JSON.parse(r.data).text, /hello/);
    r = await req('GET', `/api/file?${qp}&path=${encodeURIComponent('../../etc/passwd')}`);
    assert.equal(r.code, 400);
    r = await req('GET', `/api/state?project=${encodeURIComponent(os.tmpdir())}`);
    assert.equal(r.code, 404);
    step('console: reads project files only, unknown projects refused');

    r = await req('GET', `/api/state?${qp}`, { headers: { host: `evil.example:${port}` } });
    assert.equal(r.code, 403);
    r = await req('POST', `/api/config?${qp}`, { headers: { origin: 'https://evil.example', 'content-type': 'application/json' }, body: '{"allow_commands":true}' });
    assert.equal(r.code, 403);
    r = await req('POST', `/api/config?${qp}`, { headers: { 'content-type': 'application/json' }, body: '{"allow_commands":true}' });
    assert.equal(r.code, 403);
    assert(!fs.existsSync(path.join(project, '.bridge', 'config.json')));
    r = await req('POST', `/api/config?${qp}`, { headers: { origin: `http://localhost:${port}`, 'content-type': 'application/json' }, body: '{"model":"fake-model","allow_commands":false}' });
    assert.equal(r.code, 200, r.data);
    assert.equal(JSON.parse(fs.readFileSync(path.join(project, '.bridge', 'config.json'), 'utf8')).model, 'fake-model');
    step('console: foreign host / cross-site writes refused, same-origin settings saved');
  } finally { proc.kill(); }
}

// Claude Code plugin: the manifest, the marketplace entry and package.json agree, and every
// path they point to exists.
function pluginTests() {
  const root = path.join(__dirname, '..');
  const read = (f) => JSON.parse(fs.readFileSync(path.join(root, f), 'utf8'));
  const pkg = read('package.json');
  const plugin = read('.claude-plugin/plugin.json');
  const market = read('.claude-plugin/marketplace.json');
  assert.equal(plugin.name, pkg.name);
  assert.equal(plugin.version, pkg.version, 'plugin.json and package.json versions differ');
  const entry = market.plugins.find((p) => p.name === plugin.name);
  assert(entry, 'marketplace lists the plugin');
  assert.equal(entry.source, './');
  const skill = fs.readFileSync(path.join(root, 'skills', plugin.name, 'SKILL.md'), 'utf8');
  assert.match(skill, new RegExp(`^---\\r?\\nname: ${plugin.name}\\r?\\n`));
  const servers = Object.values(plugin.mcpServers);
  assert.equal(servers.length, 1);
  const entryFile = servers[0].args[0].replace('${CLAUDE_PLUGIN_ROOT}', root);
  assert(fs.existsSync(entryFile), `${servers[0].args[0]} exists`);
  assert(fs.existsSync(path.join(root, plugin.icon)), 'icon exists');
  step('Claude Code plugin: manifest, marketplace, skill and server paths agree');
}

(async () => {
  pluginTests();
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
    // No model, no task: the bridge refuses and creates nothing.
    let r = await s.call('antigravity_dispatch', { title: 'No model', spec });
    assert(r.isError && /model is required/i.test(r.text), r.text);
    assert(!fs.existsSync(path.join(project, '.bridge', 'tasks', '001-no-model.json')));
    step('dispatch without a model is refused');

    const model = live ? (process.env.AGY_TEST_MODEL || 'gemini-3.8-flash-low') : 'fake-model';
    r = await s.call('antigravity_dispatch', { title: 'Create app file', agent: 'Test engineer', model, spec, wait_seconds: live ? 600 : 60, timeout_minutes: 10 });
    assert(!r.isError, r.text);
    assert.match(r.text, /Status: awaiting_review/, r.text);
    assert.match(r.text, /\+ app\.txt/, r.text);
    assert.match(r.text, /REPORT/, r.text);
    assert.match(r.text, /Agent: Test engineer, model /, r.text);
    assert(fs.existsSync(path.join(project, '.bridge', 'tasks', '001-create-app-file.md')));
    const m1 = JSON.parse(fs.readFileSync(path.join(project, '.bridge', 'tasks', '001-create-app-file.json'), 'utf8'));
    assert.equal(m1.agent, 'Test engineer');
    assert.match(m1.runs[0].prompt, /You are the Test engineer/);
    step('dispatch: task ran with its agent role and model, changes detected, report returned');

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

      // Live timeline: Claude's messages and Antigravity's streamed steps.
      const tl = fs.readFileSync(path.join(project, '.bridge', 'timeline.ndjson'), 'utf8')
        .trim().split('\n').map((l) => JSON.parse(l));
      const kinds = tl.map((e) => `${e.actor}:${e.kind}`);
      for (const k of ['claude:spec', 'antigravity:run_start', 'antigravity:tool', 'antigravity:text', 'antigravity:result',
        'antigravity:run_end', 'claude:review', 'claude:followup']) assert(kinds.includes(k), `timeline missing ${k}`);
      assert(tl.some((e) => e.kind === 'tool' && e.state === 'ACTIVE') && tl.some((e) => e.kind === 'tool' && e.state === 'DONE'));
      step('timeline records spec, streamed steps, review and follow-up');

      // The user's console settings override Claude's arguments.
      const bridge = require('../server/bridge');
      bridge.writeConfig(project, { model: 'user-model', mode: 'plan', allow_commands: false });
      r = await s.call('antigravity_dispatch', { title: 'User settings', spec: 'x', model: 'claude-model', skip_permissions: true, wait_seconds: 60 });
      assert.equal(fs.readFileSync(path.join(project, 'model-used.txt'), 'utf8'), 'user-model');
      const m2 = JSON.parse(fs.readFileSync(path.join(project, '.bridge', 'tasks', '002-user-settings.json'), 'utf8'));
      assert.equal(m2.runs[0].mode, 'plan');
      assert.equal(m2.runs[0].skip_permissions, false);
      assert.match(r.text, /User settings from the console/);
      fs.rmSync(path.join(project, '.bridge', 'config.json'));
      step('user settings from the console override Claude');

      process.env.AGB_REGISTRY = registry;
      assert(bridge.listProjects().some((p) => path.resolve(p.dir) === path.resolve(project)));
      step('project registered for the console');
    }

    r = await s.call('antigravity_get_task', { task_id: '999' });
    assert(r.isError && /Unknown task_id/.test(r.text));
    step('unknown task gives a clean error');
  } finally { s.proc.kill(); }

  if (!live) {
    // Background behaviour: wait_seconds 0 returns "running", antigravity_wait collects it.
    const s2 = startServer({ FAKE_AGY_DELAY_MS: '2500', FAKE_AGY_STRAY: '1' });
    try {
      await s2.rpc('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'test', version: '0' } });
      let r = await s2.call('antigravity_dispatch', { title: 'Slow task', model: 'fake-model', spec: 'x', wait_seconds: 0 });
      assert.match(r.text, /Status: running/, r.text);
      r = await s2.call('antigravity_followup', { task_id: '3', message: 'y' });
      assert(r.isError && /still running/.test(r.text), r.text);
      r = await s2.call('antigravity_wait', { task_id: '3', wait_seconds: 30 });
      assert.match(r.text, /Status: awaiting_review/, r.text);
      assert(!/stray\.txt/.test(r.text), 'a file written by another agent must not be credited to this one');
      assert(fs.existsSync(path.join(project, 'stray.txt')));
      step('parallel agents: each run is credited only with the files it touched');
      step('long task: returns running, then antigravity_wait collects it');
    } finally { s2.proc.kill(); }

    const s3 = startServer({ FAKE_AGY_FAIL: '1' });
    try {
      await s3.rpc('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'test', version: '0' } });
      const r = await s3.call('antigravity_dispatch', { title: 'Broken', model: 'fake-model', spec: 'x', wait_seconds: 30 });
      assert.match(r.text, /Status: failed/, r.text);
      assert.match(r.text, /exited with code 3/, r.text);
      step('failed run is reported with a pointer to the log');
    } finally { s3.proc.kill(); }

    // Project opened through a link (like macOS /var -> /private/var) while the agent
    // reports real paths: its files must still be credited to it.
    const realDir = fs.mkdtempSync(path.join(os.tmpdir(), 'agb-real-'));
    const linkDir = `${realDir}-link`;
    fs.symlinkSync(realDir, linkDir, process.platform === 'win32' ? 'junction' : 'dir');
    const s4 = startServer({ FAKE_AGY_REALPATH: '1' });
    try {
      await s4.rpc('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'test', version: '0' } });
      const r = await s4.rpc('tools/call', { name: 'antigravity_dispatch', arguments: { project_dir: linkDir, title: 'Linked', model: 'fake-model', spec: 'x', wait_seconds: 30 } });
      const text = r.result.content[0].text;
      assert.match(text, /\+ app\.txt/, text);
      step('project opened through a symlink: the agent is still credited with its files');
    } finally {
      s4.proc.kill();
      try { fs.unlinkSync(linkDir); } catch { try { fs.rmdirSync(linkDir); } catch { /* already gone */ } }
      fs.rmSync(realDir, { recursive: true, force: true });
    }

    // A worker that dies mid-run leaves no result: Claude must still be told why.
    const s5 = startServer({ FAKE_AGY_DELAY_MS: '60000' });
    try {
      await s5.rpc('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'test', version: '0' } });
      let r = await s5.call('antigravity_dispatch', { title: 'Killed worker', model: 'fake-model', spec: 'x', wait_seconds: 0 });
      const id = r.text.match(/^Task (\S+):/)[1];
      const metaFile = path.join(project, '.bridge', 'tasks', `${id}.json`);
      let meta;
      for (let i = 0; i < 50; i++) {
        meta = JSON.parse(fs.readFileSync(metaFile, 'utf8'));
        if (meta.worker_pid && meta.agy_pid) break;
        await new Promise((res) => setTimeout(res, 100));
      }
      assert(meta.worker_pid && meta.agy_pid, 'worker and agy pids recorded');
      for (const pid of [meta.worker_pid, meta.agy_pid]) { // the worker first, so it cannot record a result
        if (process.platform === 'win32') require('child_process').spawnSync('taskkill', ['/PID', String(pid), '/T', '/F'], { windowsHide: true });
        else { try { process.kill(pid, 'SIGKILL'); } catch { /* gone */ } }
      }
      await new Promise((res) => setTimeout(res, 500));
      r = await s5.call('antigravity_get_task', { task_id: id });
      assert.match(r.text, /Status: failed/, r.text);
      assert.match(r.text, /Error: Worker process exited without a result\. See \.bridge[\\/]runs[\\/]\S+\.run1\.log/, r.text);
      step('a worker that dies mid-run is reported with its reason and log');
    } finally { s5.proc.kill(); }
  }

  if (!live) await consoleTests();

  fs.rmSync(project, { recursive: true, force: true });
  fs.rmSync(registry, { force: true });
  console.log(`\nAll ${live ? 'live ' : ''}tests passed.`);
})().catch((e) => { console.error('\nTEST FAILED:', e.message); console.error(`Project left at ${project}`); process.exit(1); });
