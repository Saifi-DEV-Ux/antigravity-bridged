'use strict';
// Shared run() for providers whose models only chat (Ollama, OpenAI-compatible
// servers): the bridge's agent harness does the tool work, and the conversation is
// kept in .bridge/runs/<task>.messages.json so a follow-up continues it.

const fs = require('fs');
const path = require('path');
const { runAgent, projectMap } = require('../harness');

function messagesFile(projectDir, taskId) {
  return path.join(projectDir, '.bridge', 'runs', `${taskId}.messages.json`);
}

// endpoint(model): { api, baseUrl, apiKey, toolMode, numCtx, think, maxContextChars }, or a Promise of it
function makeRun(name, endpoint) {
  return async function run(ctx) {
    const { projectDir, taskId, run: r, model } = ctx;
    const ep = await endpoint(model);
    const file = messagesFile(projectDir, taskId);
    let history = [];
    if (r.conversation_id) {
      try { history = JSON.parse(fs.readFileSync(file, 'utf8')); } catch { /* start fresh */ }
    }
    // A conversation that switched to text mode stays in it.
    if (history[0] && history[0].role === 'system' && String(history[0].content).includes('How to use tools:')) ep.toolMode = 'text';
    ctx.log(`[${new Date().toISOString()}] ${name} ${ep.api} ${ep.baseUrl} model=${model} tools=${ep.toolMode || 'native'} mode=${r.mode} commands=${Boolean(r.skip_permissions)}\n`);

    // The time limit also stops a model request or a command in progress, not only the
    // next step.
    const controller = new AbortController();
    const timeoutMs = r.timeout_minutes * 60 * 1000;
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    // A fresh conversation starts with a map of the project, so the model spends its
    // steps on the task rather than on finding its way around.
    const map = !history.length && !process.env.AGB_NO_PROJECT_MAP ? projectMap(projectDir) : '';
    const out = await runAgent({
      ...ep,
      model,
      projectDir,
      taskId,
      prompt: map ? `${r.prompt}\n\n${map}` : r.prompt,
      history,
      readOnly: r.mode === 'plan',
      allowCommands: Boolean(r.skip_permissions),
      timeoutMs,
      emit: ctx.emit,
      credit: ctx.credit,
      log: ctx.log,
      signal: controller.signal,
    }).finally(() => clearTimeout(timer));

    try { fs.writeFileSync(file, JSON.stringify(out.messages, null, 1)); } catch (e) { ctx.log(`could not save the conversation: ${e.message}\n`); }
    ctx.log(`\n[${out.ok ? 'done' : 'failed'} after ${out.steps} steps] ${out.error || ''}\n`);
    const usage = { input_tokens: out.usage.prompt_tokens, output_tokens: out.usage.completion_tokens };
    ctx.emit({ kind: 'result', status: out.ok ? 'SUCCESS' : 'FAILED', response: out.response, usage, error: out.error });
    return {
      ok: out.ok,
      status: out.ok ? 'SUCCESS' : 'FAILED',
      conversation_id: `${name}:${taskId}`,
      response: out.response,
      usage,
      error: out.ok ? undefined : `${out.error} See ${ctx.logRel}`,
      exit_code: out.ok ? 0 : 1,
      streamed: true,
    };
  };
}

// fetch with a timeout, for quick discovery calls.
async function getJson(url, { method = 'GET', body, headers = {}, timeoutMs = 4000 } = {}) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      redirect: 'error',
      method, headers: { ...(body ? { 'content-type': 'application/json' } : {}), ...headers },
      body: body ? JSON.stringify(body) : undefined, signal: controller.signal,
    });
    if (!res.ok) throw new Error(`${url} answered ${res.status}`);
    return await res.json();
  } finally { clearTimeout(timer); }
}

module.exports = { makeRun, getJson, messagesFile };
