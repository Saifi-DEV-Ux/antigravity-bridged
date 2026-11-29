#!/usr/bin/env node
'use strict';
// Antigravity Bridged: MCP server (stdio, zero dependencies).
// Claude plans and reviews; Antigravity (via its `agy` CLI) writes the code.

const bridge = require('./bridge');
const pkg = require('../package.json');

// Worker mode: `node index.js --worker <projectDir> <taskId> <runN>`
if (process.argv[2] === '--worker') {
  const [, , , projectDir, taskId, runN] = process.argv;
  bridge.runWorker(projectDir, taskId, Number(runN))
    .catch((e) => { console.error(e); process.exitCode = 1; });
  return;
}

const DEFAULT_WAIT = 300;
const MAX_WAIT = 1800;

// ---------- live console (auto-started so the user can watch every run) ----------

const http = require('http');
const path = require('path');
const { spawn } = require('child_process');

const CONSOLE_PORT = Number(process.env.AGB_CONSOLE_PORT) || 4590;
const consoleUrl = (projectDir) => `http://localhost:${CONSOLE_PORT}/${projectDir ? `?project=${encodeURIComponent(projectDir)}` : ''}`;

function pingConsole() {
  return new Promise((resolve) => {
    const req = http.get({ host: '127.0.0.1', port: CONSOLE_PORT, path: '/api/ping', headers: { host: `127.0.0.1:${CONSOLE_PORT}` }, timeout: 800 }, (res) => {
      let body = ''; res.on('data', (d) => { body += d; });
      res.on('end', () => { try { resolve(JSON.parse(body).app === 'antigravity-bridged-console'); } catch { resolve(false); } });
    });
    req.on('timeout', () => { req.destroy(); resolve(false); });
    req.on('error', () => resolve(false));
  });
}

async function ensureConsole() {
  if (process.env.AGB_NO_CONSOLE) return false;
  if (await pingConsole()) return true;
  const child = spawn(process.execPath, [path.join(__dirname, 'console.js')], { detached: true, windowsHide: true, stdio: 'ignore' });
  child.unref();
  for (let i = 0; i < 20; i++) {
    await new Promise((r) => setTimeout(r, 200));
    if (await pingConsole()) return true;
  }
  return false;
}

async function withConsoleLine(text, projectDir) {
  const up = await ensureConsole();
  return up ? `${text}\n\nLive console (the user can watch and steer this run): ${consoleUrl(projectDir)}` : text;
}

const projectProp = {
  type: 'string',
  description: 'Absolute path of the project folder Antigravity works in. Defaults to the current working directory.',
};
const runProps = {
  model: { type: 'string', description: 'Antigravity model id from antigravity_models, chosen for the job (e.g. a high-reasoning model for complex code, a fast one for docs). Required for dispatch unless the user set one in the Live Console; a follow-up reuses the task\'s model when omitted. The user sees it on the agent.' },
  mode: { type: 'string', enum: ['accept-edits', 'auto', 'plan'], description: 'Antigravity execution mode. Default accept-edits.' },
  skip_permissions: { type: 'boolean', description: 'Auto-approve every tool request in Antigravity, including terminal commands. Only when the user allowed it.' },
  timeout_minutes: { type: 'number', description: 'Hard time limit for the Antigravity run (1-240, default 30).' },
  wait_seconds: { type: 'number', description: `How long this call blocks waiting for the result (0-${MAX_WAIT}, default ${DEFAULT_WAIT}). If it is still running afterwards, call antigravity_wait.` },
};

const TOOLS = [
  {
    name: 'antigravity_dispatch',
    description: 'Send a new implementation task to Antigravity. You write the spec (goal, context, exact files, steps, acceptance checks); it is saved to .bridge/tasks/ and Antigravity implements it in the project, then writes a report to .bridge/reports/. Returns status, Antigravity\'s summary, the list of changed files and the report.',
    inputSchema: {
      type: 'object',
      properties: {
        project_dir: projectProp,
        title: { type: 'string', description: 'Short task title (becomes part of the task id).' },
        agent: { type: 'string', description: 'Role name of the Antigravity agent you are assigning, as a specialist would be called on a team, e.g. "Front-end engineer", "Technical writer", "Test engineer". Shown to the user on the agent in the Live Console and given to Antigravity as its role. Use distinct names when agents run in parallel.' },
        spec: { type: 'string', description: 'Full task spec in Markdown. Be specific: goal, context, files to touch, step-by-step plan, constraints, acceptance checks.' },
        ...runProps,
      },
      required: ['title', 'spec'],
    },
  },
  {
    name: 'antigravity_followup',
    description: 'Send review feedback or corrections on an existing task. Continues the same Antigravity conversation so it keeps its context.',
    inputSchema: {
      type: 'object',
      properties: {
        project_dir: projectProp,
        task_id: { type: 'string', description: 'Task id, e.g. "003-add-login" or just "3".' },
        message: { type: 'string', description: 'What to change or fix, in Markdown. Be concrete (file, line, expected behavior).' },
        ...runProps,
      },
      required: ['task_id', 'message'],
    },
  },
  {
    name: 'antigravity_wait',
    description: 'Wait for a running task to finish, then return its result. Use when dispatch/followup returned status "running".',
    inputSchema: {
      type: 'object',
      properties: { project_dir: projectProp, task_id: { type: 'string' }, wait_seconds: runProps.wait_seconds },
      required: ['task_id'],
    },
  },
  {
    name: 'antigravity_get_task',
    description: 'Get a task\'s status, run history, last result, changed files and full report.',
    inputSchema: { type: 'object', properties: { project_dir: projectProp, task_id: { type: 'string' } }, required: ['task_id'] },
  },
  {
    name: 'antigravity_list_tasks',
    description: 'List all bridge tasks in the project with their status.',
    inputSchema: { type: 'object', properties: { project_dir: projectProp } },
  },
  {
    name: 'antigravity_review',
    description: 'Record your review verdict on a task after checking the code yourself: approved, or changes_requested (then send antigravity_followup).',
    inputSchema: {
      type: 'object',
      properties: {
        project_dir: projectProp,
        task_id: { type: 'string' },
        verdict: { type: 'string', enum: ['approved', 'changes_requested'] },
        note: { type: 'string', description: 'Short review note.' },
      },
      required: ['task_id', 'verdict'],
    },
  },
  {
    name: 'antigravity_cancel',
    description: 'Stop a running task.',
    inputSchema: { type: 'object', properties: { project_dir: projectProp, task_id: { type: 'string' } }, required: ['task_id'] },
  },
  {
    name: 'antigravity_models',
    description: 'List the models available in the Antigravity CLI.',
    inputSchema: { type: 'object', properties: {} },
  },
  {
    name: 'antigravity_console',
    description: 'Start (if needed) the local Live Console and return its URL. The console shows Claude and Antigravity working in real time: specs, every Antigravity step, reviews and follow-ups. In it the user picks Antigravity\'s model, mode and command permission; those choices override what Claude passes. Open the URL for the user (e.g. in a browser pane).',
    inputSchema: { type: 'object', properties: { project_dir: projectProp } },
  },
];

function settingsLine(projectDir) {
  const cfg = bridge.readConfig(projectDir);
  const keys = Object.keys(cfg).filter((k) => k !== 'updated_at');
  if (!keys.length) return null;
  return `User settings from the console (override your arguments): ${keys.map((k) => `${k}=${cfg[k]}`).join(', ')}`;
}

function withSettings(text, projectDir) {
  const line = settingsLine(projectDir);
  return line ? `${text}\n\n${line}` : text;
}

function clampWait(v) {
  const n = v === undefined ? DEFAULT_WAIT : Number(v);
  return Math.min(Math.max(Number.isFinite(n) ? n : DEFAULT_WAIT, 0), MAX_WAIT);
}

function formatTask(view) {
  const lines = [`Task ${view.task_id}: ${view.title}`, `Status: ${view.status}`];
  if (view.status === 'running') {
    lines.push('Antigravity is still working. Call antigravity_wait with this task_id to keep waiting.');
  }
  const lr = view.last_run;
  if (lr && view.status !== 'running') {
    if (lr.error) lines.push(`Error: ${lr.error}`);
    if (lr.response) lines.push('', 'Antigravity summary:', lr.response.trim());
    if (lr.changes) {
      const { added = [], modified = [], deleted = [] } = lr.changes;
      lines.push('', `Changed files (last run): ${added.length} added, ${modified.length} modified, ${deleted.length} deleted`);
      for (const f of added) lines.push(`  + ${f}`);
      for (const f of modified) lines.push(`  ~ ${f}`);
      for (const f of deleted) lines.push(`  - ${f}`);
    }
  }
  const lastRun = view.runs[view.runs.length - 1];
  if (lastRun) lines.push(`Agent: ${view.agent ? `${view.agent}, ` : ''}model ${lastRun.model}, mode ${lastRun.mode}`);
  if (lr?.denied_actions?.length) {
    lines.push(`Blocked actions: ${lr.denied_actions.map((d) => d.display_name || d.action).join(', ')} (commands are not allowed; the user can allow them in the console)`);
  }
  lines.push('', `Spec: ${view.files.spec}`, `Report: ${view.files.report || '(not written yet)'}`);
  if (view.report) lines.push('', '----- REPORT -----', view.report.trim());
  if (view.status === 'awaiting_review') {
    lines.push('', 'Next: review the changed files yourself (read them, run the checks), then call antigravity_review, and antigravity_followup if changes are needed.');
  }
  return lines.join('\n');
}

async function callTool(name, args = {}) {
  switch (name) {
    case 'antigravity_dispatch': {
      const { projectDir, taskId } = bridge.dispatch(args);
      ensureConsole();
      await bridge.waitFor(projectDir, taskId, clampWait(args.wait_seconds));
      return withConsoleLine(withSettings(formatTask(bridge.taskView(projectDir, taskId)), projectDir), projectDir);
    }
    case 'antigravity_followup': {
      const { projectDir, taskId } = bridge.followup(args);
      ensureConsole();
      await bridge.waitFor(projectDir, taskId, clampWait(args.wait_seconds));
      return withConsoleLine(withSettings(formatTask(bridge.taskView(projectDir, taskId)), projectDir), projectDir);
    }
    case 'antigravity_console': {
      const projectDir = args.project_dir ? bridge.resolveProject(args.project_dir) : null;
      if (projectDir) bridge.registerProject(projectDir);
      const up = await ensureConsole();
      if (!up) return `Error: the console could not start on port ${CONSOLE_PORT}. Run \`node "${path.join(__dirname, 'console.js')}"\` to see why.`;
      return `Live console: ${consoleUrl(projectDir)}`;
    }
    case 'antigravity_wait': {
      const projectDir = bridge.resolveProject(args.project_dir);
      const taskId = bridge.resolveTaskId(projectDir, String(args.task_id));
      await bridge.waitFor(projectDir, taskId, clampWait(args.wait_seconds));
      return formatTask(bridge.taskView(projectDir, taskId));
    }
    case 'antigravity_get_task': {
      const projectDir = bridge.resolveProject(args.project_dir);
      const taskId = bridge.resolveTaskId(projectDir, String(args.task_id));
      return formatTask(bridge.taskView(projectDir, taskId));
    }
    case 'antigravity_list_tasks': {
      const tasks = bridge.listTasks(args.project_dir);
      if (!tasks.length) return 'No bridge tasks in this project yet.';
      return tasks.map((t) => `${t.task_id}  [${t.status}]  runs:${t.runs}  ${t.title}`).join('\n');
    }
    case 'antigravity_review': {
      const projectDir = bridge.resolveProject(args.project_dir);
      const taskId = bridge.resolveTaskId(projectDir, String(args.task_id));
      const m = bridge.setStatus(projectDir, taskId, args.verdict, args.note);
      return `Task ${taskId} marked ${m.status}.`;
    }
    case 'antigravity_cancel': {
      const projectDir = bridge.resolveProject(args.project_dir);
      const taskId = bridge.resolveTaskId(projectDir, String(args.task_id));
      return bridge.cancel(projectDir, taskId);
    }
    case 'antigravity_models':
      return bridge.listModels();
    default:
      throw new Error(`Unknown tool: ${name}`);
  }
}

// ---------- JSON-RPC over stdio (newline-delimited) ----------

function send(msg) { process.stdout.write(`${JSON.stringify(msg)}\n`); }

async function handle(msg) {
  const { id, method, params } = msg;
  const isRequest = id !== undefined && id !== null;
  try {
    let result;
    switch (method) {
      case 'initialize':
        result = {
          protocolVersion: params?.protocolVersion || '2025-06-18',
          capabilities: { tools: {} },
          serverInfo: { name: 'antigravity-bridged', version: pkg.version },
          instructions: 'Claude is the architect: plan, write precise specs, dispatch them to Antigravity with antigravity_dispatch, then review the changed code yourself before approving or sending antigravity_followup.',
        };
        break;
      case 'ping': result = {}; break;
      case 'tools/list': result = { tools: TOOLS }; break;
      case 'tools/call': {
        try {
          const text = await callTool(params?.name, params?.arguments || {});
          result = { content: [{ type: 'text', text }] };
        } catch (e) {
          result = { content: [{ type: 'text', text: `Error: ${e.message}` }], isError: true };
        }
        break;
      }
      default:
        if (!isRequest) return; // notifications (initialized, cancelled, ...)
        return send({ jsonrpc: '2.0', id, error: { code: -32601, message: `Method not found: ${method}` } });
    }
    if (isRequest) send({ jsonrpc: '2.0', id, result });
  } catch (e) {
    if (isRequest) send({ jsonrpc: '2.0', id, error: { code: -32603, message: e.message } });
  }
}

let buf = '';
process.stdin.setEncoding('utf8');
process.stdin.on('data', (chunk) => {
  buf += chunk;
  let i;
  while ((i = buf.indexOf('\n')) >= 0) {
    const line = buf.slice(0, i).trim();
    buf = buf.slice(i + 1);
    if (!line) continue;
    let msg;
    try { msg = JSON.parse(line); } catch { send({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error' } }); continue; }
    handle(msg);
  }
});
process.stdin.on('end', () => process.exit(0));
