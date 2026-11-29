#!/usr/bin/env node
'use strict';
// Antigravity Bridged Live Console: a local web page that shows Claude and
// Antigravity working together in real time, and lets the user steer the agent.
// Zero dependencies. Listens on 127.0.0.1 only.
//
//   node server/console.js            (port 4590, or AGB_CONSOLE_PORT)

const http = require('http');
const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');
const bridge = require('./bridge');
const pkg = require('../package.json');

const PORT = Number(process.env.AGB_CONSOLE_PORT) || 4590;
const HOST = '127.0.0.1';
const UI_FILE = path.join(__dirname, 'console.html');
const MAX_FILE_BYTES = 400 * 1024;
const MAX_BODY_BYTES = 16 * 1024;

// ---------- helpers ----------

function json(res, code, data) {
  res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify(data));
}

function allowedHosts() {
  return new Set([`127.0.0.1:${PORT}`, `localhost:${PORT}`]);
}

// Blocks DNS rebinding (Host) and cross-site requests (Origin) so that no web
// page can read the user's code or flip agent permissions through this server.
function trusted(req, { write = false } = {}) {
  if (!allowedHosts().has(String(req.headers.host || '').toLowerCase())) return false;
  const origin = req.headers.origin;
  if (origin) {
    try { if (!allowedHosts().has(new URL(origin).host.toLowerCase())) return false; } catch { return false; }
  } else if (write) {
    return false; // browsers always send Origin on POST from a page
  }
  return true;
}

// Only projects the bridge has worked in can be opened.
function projectFrom(url) {
  const want = url.searchParams.get('project');
  if (!want) return null;
  const hit = bridge.listProjects().find((p) => path.resolve(p.dir) === path.resolve(want));
  return hit ? path.resolve(hit.dir) : null;
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    let size = 0; const chunks = [];
    req.on('data', (c) => {
      size += c.length;
      if (size > MAX_BODY_BYTES) { reject(new Error('Body too large')); req.destroy(); return; }
      chunks.push(c);
    });
    req.on('end', () => {
      try { resolve(JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}')); } catch { reject(new Error('Bad JSON')); }
    });
    req.on('error', reject);
  });
}

function projectState(projectDir) {
  const tasks = bridge.listTaskIds(projectDir).map((id) => {
    let m; try { m = bridge.loadMeta(projectDir, id); } catch { return null; }
    const p = bridge.paths(projectDir, id);
    const followups = fs.existsSync(p.tasks)
      ? fs.readdirSync(p.tasks).filter((f) => f.startsWith(`${id}.followup-`)).length : 0;
    return {
      id, title: m.title, agent: m.agent || null, status: m.status, created_at: m.created_at, updated_at: m.updated_at,
      conversation_id: m.conversation_id || null, followups,
      has_report: fs.existsSync(p.report),
      runs: m.runs.map((r) => ({
        n: r.n, kind: r.kind, status: r.status, model: r.model || 'default', mode: r.mode,
        allow_commands: Boolean(r.skip_permissions), settings_from: r.settings_from || 'claude',
        started_at: r.started_at, finished_at: r.finished_at, duration_seconds: r.duration_seconds,
        changes: r.changes, error: r.error,
      })),
      notes: m.notes || [],
    };
  }).filter(Boolean);
  return { project: { dir: projectDir, name: path.basename(projectDir) }, config: bridge.readConfig(projectDir), tasks };
}

function stateSignature(projectDir) {
  const dir = bridge.paths(projectDir).tasks;
  let sig = '';
  try {
    for (const f of fs.readdirSync(dir).sort()) {
      if (!f.endsWith('.json')) continue;
      const st = fs.statSync(path.join(dir, f)); sig += `${f}:${st.mtimeMs};`;
    }
  } catch { /* none yet */ }
  try { sig += `cfg:${fs.statSync(path.join(bridge.paths(projectDir).root, 'config.json')).mtimeMs}`; } catch { /* none */ }
  return sig;
}

// ---------- models (cached; `agy models` takes a few seconds) ----------

let modelCache = null;
let modelCacheAt = 0;
function getModels() {
  if (modelCache && Date.now() - modelCacheAt < 10 * 60 * 1000) return Promise.resolve(modelCache);
  return new Promise((resolve) => {
    let agy; try { agy = bridge.findAgy(); } catch { resolve([]); return; }
    const [cmd, args] = agy.endsWith('.js') ? [process.execPath, [agy, 'models']] : [agy, ['models']];
    const child = spawn(cmd, args, { windowsHide: true });
    let out = '';
    const timer = setTimeout(() => child.kill(), 60000);
    child.stdout.on('data', (d) => { out += d; });
    child.on('close', () => {
      clearTimeout(timer);
      const list = out.split(/\r?\n/).map((l) => l.split('\t')).filter((x) => x.length >= 2 && /^[\w.:-]+$/.test(x[0].trim()))
        .map(([id, name]) => ({ id: id.trim(), name: name.trim() }));
      if (list.length) { modelCache = list; modelCacheAt = Date.now(); }
      resolve(list);
    });
    child.on('error', () => { clearTimeout(timer); resolve([]); });
  });
}

// ---------- history backfill ----------
// Tasks dispatched before the timeline existed (or by an older bridge) have no
// Claude events in it. Their specs, follow-ups and review notes are on disk, so
// rebuild those events from the task files, marked `from_files: true`.

function backfill(projectDir, events) {
  const seen = new Set(events.filter((e) => e.actor === 'claude').map((e) => `${e.kind}|${e.task}|${e.n || ''}`));
  const runStarts = new Map();
  for (const e of events) if (e.kind === 'run_start') runStarts.set(`${e.task}#${e.run}`, e.ts);
  const out = [];
  for (const id of bridge.listTaskIds(projectDir)) {
    let meta; try { meta = bridge.loadMeta(projectDir, id); } catch { continue; }
    const p = bridge.paths(projectDir, id);
    const at = (iso, fallback) => (iso ? new Date(new Date(iso).getTime() - 1).toISOString() : fallback);
    if (!seen.has(`spec|${id}|`) && !events.some((e) => e.actor === 'claude' && e.kind === 'spec' && e.task === id)) {
      const text = bridge.readText(p.spec);
      if (text) {
        out.push({
          ts: at(runStarts.get(`${id}#1`) || meta.runs[0]?.started_at, meta.created_at), actor: 'claude', kind: 'spec',
          task: id, title: meta.title, agent: meta.agent, text: text.replace(/^# .*\r?\n+/, ''), from_files: true,
        });
      }
    }
    // Runs from before the live feed: rebuild their start and outcome from the task record.
    for (const r of meta.runs) {
      if (runStarts.has(`${id}#${r.n}`) || !r.started_at) continue;
      const base = { actor: 'antigravity', task: id, run: r.n, from_files: true };
      out.push({ ...base, ts: r.started_at, kind: 'run_start', model: r.model || 'default', agent: meta.agent, mode: r.mode, allow_commands: Boolean(r.skip_permissions) });
      if (r.finished_at) {
        out.push({
          ...base, ts: r.finished_at, kind: 'run_end', status: r.status === 'done' || r.status === 'awaiting_review' ? 'done' : r.status,
          duration: r.duration_seconds, changes: r.changes, error: r.error,
        });
      }
    }
    for (const r of meta.runs) {
      if (r.kind !== 'followup') continue;
      if (events.some((e) => e.actor === 'claude' && e.kind === 'followup' && e.task === id && e.ts <= (runStarts.get(`${id}#${r.n}`) || r.started_at) && e.ts >= (meta.runs[r.n - 2]?.started_at || ''))) continue;
      const text = bridge.readText(path.join(p.tasks, `${id}.followup-${r.n}.md`));
      if (text) out.push({ ts: at(runStarts.get(`${id}#${r.n}`) || r.started_at), actor: 'claude', kind: 'followup', task: id, text: text.replace(/^# .*\r?\n+/, ''), from_files: true });
    }
    for (const n of meta.notes || []) {
      if (n.status !== 'approved' && n.status !== 'changes_requested') continue;
      if (events.some((e) => e.actor === 'claude' && e.kind === 'review' && e.task === id && Math.abs(new Date(e.ts) - new Date(n.at)) < 5000)) continue;
      out.push({ ts: n.at, actor: 'claude', kind: 'review', task: id, verdict: n.status, text: n.note || '', from_files: true });
    }
  }
  return [...events, ...out].sort((a, b) => String(a.ts).localeCompare(String(b.ts)));
}

// ---------- live stream (Server-Sent Events) ----------

function stream(req, res, projectDir) {
  res.writeHead(200, {
    'Content-Type': 'text/event-stream; charset=utf-8',
    'Cache-Control': 'no-store',
    Connection: 'keep-alive',
    'X-Accel-Buffering': 'no',
  });
  const file = bridge.timelineFile(projectDir);
  let offset = 0;
  let carry = '';
  let lastSig = '';
  const send = (event, data) => res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);

  const pump = () => {
    let st; try { st = fs.statSync(file); } catch { return; }
    if (st.size < offset) { offset = 0; carry = ''; send('reset', {}); }
    if (st.size === offset) return;
    const fd = fs.openSync(file, 'r');
    try {
      const len = st.size - offset;
      const buf = Buffer.alloc(len);
      fs.readSync(fd, buf, 0, len, offset);
      offset = st.size;
      const text = carry + buf.toString('utf8');
      const lines = text.split('\n');
      carry = lines.pop();
      const events = [];
      for (const l of lines) { if (l.trim()) { try { events.push(JSON.parse(l)); } catch { /* skip */ } } }
      if (events.length) send('timeline', events);
    } finally { fs.closeSync(fd); }
  };
  const pushState = () => {
    const sig = stateSignature(projectDir);
    if (sig !== lastSig) { lastSig = sig; send('state', projectState(projectDir)); }
  };

  pushState();
  // First batch: the whole history, with Claude's older messages rebuilt from files.
  try {
    const st = fs.statSync(file);
    const text = fs.readFileSync(file, 'utf8').slice(0, st.size);
    offset = Buffer.byteLength(text, 'utf8');
    const events = [];
    for (const l of text.split('\n')) { if (l.trim()) { try { events.push(JSON.parse(l)); } catch { /* skip */ } } }
    send('timeline', backfill(projectDir, events));
  } catch {
    send('timeline', backfill(projectDir, []));
  }
  send('ready', { version: pkg.version });
  const tick = setInterval(() => { try { pump(); pushState(); } catch { /* keep streaming */ } }, 400);
  const ping = setInterval(() => res.write(': ping\n\n'), 15000);
  req.on('close', () => { clearInterval(tick); clearInterval(ping); });
}

// ---------- files the agent touched ----------

function readProjectFile(projectDir, rel) {
  if (!rel || typeof rel !== 'string') throw new Error('path is required');
  const abs = path.resolve(projectDir, rel);
  const inside = abs === projectDir || abs.startsWith(projectDir + path.sep);
  if (!inside) throw new Error('Path is outside the project');
  const parts = path.relative(projectDir, abs).split(path.sep);
  if (parts.some((x) => x === '.git' || x === 'node_modules' || /^\.env/i.test(x))) throw new Error('This file is not shown');
  const real = fs.realpathSync(abs);
  const realRoot = fs.realpathSync(projectDir);
  if (real !== realRoot && !real.startsWith(realRoot + path.sep)) throw new Error('Path is outside the project');
  const st = fs.statSync(real);
  if (!st.isFile()) throw new Error('Not a file');
  const buf = fs.readFileSync(real).subarray(0, MAX_FILE_BYTES);
  if (buf.includes(0)) return { path: rel, binary: true, size: st.size };
  return { path: path.relative(projectDir, real).split(path.sep).join('/'), size: st.size, truncated: st.size > MAX_FILE_BYTES, text: buf.toString('utf8') };
}

function readDoc(projectDir, taskId, which) {
  const id = bridge.resolveTaskId(projectDir, taskId);
  const p = bridge.paths(projectDir, id);
  let file;
  if (which === 'spec') file = p.spec;
  else if (which === 'report') file = p.report;
  else if (/^followup-\d+$/.test(which)) file = path.join(p.tasks, `${id}.${which}.md`);
  else throw new Error('Unknown document');
  const text = bridge.readText(file);
  if (text === null) throw new Error('Not written yet');
  return { task: id, which, text };
}

// ---------- server ----------

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://${HOST}:${PORT}`);
  const write = req.method !== 'GET' && req.method !== 'HEAD';
  if (!trusted(req, { write })) return json(res, 403, { error: 'Forbidden' });
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'no-referrer');

  try {
    if (req.method === 'GET' && url.pathname === '/') {
      res.writeHead(200, {
        'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store',
        'Content-Security-Policy': "default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self'; frame-ancestors 'self' vscode-webview: vscode-file:",
      });
      return res.end(fs.readFileSync(UI_FILE));
    }
    if (url.pathname === '/api/ping') return json(res, 200, { ok: true, app: 'antigravity-bridged-console', version: pkg.version });
    if (url.pathname === '/api/projects') return json(res, 200, { projects: bridge.listProjects() });
    if (url.pathname === '/api/models') return json(res, 200, { models: await getModels() });

    const projectDir = projectFrom(url);
    if (!projectDir) return json(res, 404, { error: 'Unknown project' });

    if (req.method === 'GET' && url.pathname === '/api/state') return json(res, 200, projectState(projectDir));
    if (req.method === 'GET' && url.pathname === '/api/stream') return stream(req, res, projectDir);
    if (req.method === 'GET' && url.pathname === '/api/file') return json(res, 200, readProjectFile(projectDir, url.searchParams.get('path')));
    if (req.method === 'GET' && url.pathname === '/api/doc') {
      return json(res, 200, readDoc(projectDir, String(url.searchParams.get('task') || ''), String(url.searchParams.get('which') || '')));
    }
    if (req.method === 'POST' && url.pathname === '/api/config') {
      const body = await readBody(req);
      return json(res, 200, { config: bridge.writeConfig(projectDir, body) });
    }
    if (req.method === 'POST' && url.pathname === '/api/cancel') {
      const body = await readBody(req);
      const id = bridge.resolveTaskId(projectDir, String(body.task || ''));
      return json(res, 200, { message: bridge.cancel(projectDir, id, 'user') });
    }
    return json(res, 404, { error: 'Not found' });
  } catch (e) {
    return json(res, 400, { error: e.message });
  }
});

server.on('error', (e) => {
  if (e.code === 'EADDRINUSE') { console.error(`Port ${PORT} is busy (the console may already be running).`); process.exit(0); }
  console.error(e); process.exit(1);
});
server.listen(PORT, HOST, () => console.log(`Antigravity Bridged console: http://localhost:${PORT}`));
