'use strict';
// Stand-in for a local model server, used by test/smoke.js. It speaks both Ollama's
// API (/api/tags, /api/show, /api/chat) and the OpenAI-compatible one (/v1/models,
// /v1/chat/completions), and plays a fixed script of tool calls so the bridge's agent
// harness can be tested end to end without a real model.
//
// Script for a task (turn = assistant replies since the last user message):
//   0  read the spec
//   1  create hello.txt, try to escape the project, try to read .env
//   2  edit hello.txt, plus one malformed tool call
//   3  write the report
//   4  finish
// A follow-up edits hello.txt again and answers in plain text.
// A spec containing PLAN-ONLY tries to write a file (refused in plan mode), then answers.

const http = require('http');

function lastUserIndex(messages) {
  for (let i = messages.length - 1; i >= 0; i--) if (messages[i].role === 'user') return i;
  return -1;
}

function taskIdFrom(messages) {
  for (const m of messages) {
    const hit = typeof m.content === 'string' && m.content.match(/\.bridge\/tasks\/([\w-]+?)(?:\.followup-\d+)?\.md/);
    if (hit) return hit[1];
  }
  return 'unknown';
}

let callSeq = 0;
const call = (name, args, raw) => ({ id: `call_${++callSeq}`, type: 'function', function: { name, arguments: raw !== undefined ? raw : args } });

// Returns { content, calls } for the next assistant turn.
function script(messages) {
  const u = lastUserIndex(messages);
  const turn = messages.slice(u + 1).filter((m) => m.role === 'assistant').length;
  const prompt = String(messages[u]?.content || '');
  const id = taskIdFrom(messages);
  const specText = messages.filter((m) => m.role === 'tool').map((m) => m.content).join('\n');

  if (/follow-up/i.test(prompt)) {
    if (turn === 0) return { calls: [call('edit_file', { path: 'hello.txt', old_text: 'hello world', new_text: 'hello world!' })] };
    return { content: 'Applied the follow-up: hello.txt now ends with an exclamation mark.' };
  }
  if (turn === 0) return { calls: [call('read_file', { path: `.bridge/tasks/${id}.md` })] };
  if (/PLAN-ONLY/.test(specText)) {
    if (turn === 1) return { calls: [call('write_file', { path: 'plan-should-not-exist.txt', content: 'x' })] };
    return { content: 'Plan mode: I could not write files, as expected.' };
  }
  if (/SLOW-TASK/.test(specText)) {
    return { calls: [call('list_dir', { path: '.' })] }; // loops until the step limit or a cancel
  }
  if (turn === 1) {
    return {
      calls: [
        call('write_file', { path: 'hello.txt', content: 'hello\n' }),
        call('write_file', { path: '../escape.txt', content: 'should never be written' }),
        call('read_file', { path: '.env' }),
      ],
    };
  }
  if (turn === 2) {
    return { calls: [call('edit_file', { path: 'hello.txt', old_text: 'hello', new_text: 'hello world' }), call('write_file', null, '{not json')] };
  }
  if (turn === 3) return { calls: [call('write_file', { path: `.bridge/reports/${id}.md`, content: '## Summary\nCreated hello.txt.\n' })] };
  return { calls: [call('finish', { summary: 'Created hello.txt with "hello world".' })] };
}

// Text mode (no native tool calling): the tools are in the prompt and the model answers
// in JSON. Turn 0 writes text.txt, turn 1 answers without a tool call (the harness must
// ask again), turn 2 finishes.
function textScript(messages) {
  const turn = messages.filter((m) => m.role === 'assistant').length;
  const sys = String(messages[0]?.content || '');
  if (!sys.includes('How to use tools:')) return { content: 'I was not told how to use tools.' };
  if (turn === 0) {
    const call = JSON.stringify({ tool: 'write_file', args: { path: 'text.txt', content: 'text mode\n' } });
    return { content: ['I will create it.', '```json', call, '```'].join('\n') };
  }
  if (turn === 1) return { content: 'The file is written.' };
  return { content: '{"tool": "finish", "args": {"summary": "Wrote text.txt in text mode."}}' };
}

const TOOLS_MODELS = [
  { name: 'fake-coder', details: { parameter_size: '1B' } },
  { name: 'fake-text', details: { parameter_size: '70B' } },
  { name: 'fake-embed', details: {} },
];
const CAPS = { 'fake-coder': ['completion', 'tools'], 'fake-text': ['completion'], 'fake-embed': ['embedding'] };

function start(port = 0) {
  const seen = [];
  const server = http.createServer((req, res) => {
    let body = '';
    req.on('data', (d) => { body += d; });
    req.on('end', () => {
      const send = (obj, code = 200) => { res.writeHead(code, { 'content-type': 'application/json' }); res.end(JSON.stringify(obj)); };
      let json = {}; try { json = body ? JSON.parse(body) : {}; } catch { return send({ error: 'bad json' }, 400); }
      if (req.method === 'GET' && req.url === '/api/tags') return send({ models: TOOLS_MODELS });
      if (req.method === 'POST' && req.url === '/api/show') {
        return send({ capabilities: CAPS[json.model] || ['completion'] });
      }
      if (req.method === 'GET' && req.url === '/v1/models') return send({ data: [{ id: 'fake-coder' }, { id: 'fake-text' }, { id: 'nomic-embed-text' }] });
      if (req.method === 'POST' && (req.url === '/api/chat' || req.url === '/v1/chat/completions')) {
        const firstUser = (json.messages || []).find((m) => m.role === 'user');
        seen.push({ url: req.url, model: json.model, options: json.options, tools: (json.tools || []).map((t) => t.function.name), prompt: firstUser ? String(firstUser.content) : '' });
        // A server whose model has no tool calling refuses tool definitions, like many do.
        if (json.model === 'fake-text' && json.tools && req.url === '/v1/chat/completions') {
          return send({ error: { message: 'This model does not support tools' } }, 400);
        }
        const { content = '', calls = [] } = json.model === 'fake-text' ? textScript(json.messages || []) : script(json.messages || []);
        if (req.url === '/api/chat') {
          return send({
            message: { role: 'assistant', content, tool_calls: calls.map((c) => ({ function: { name: c.function.name, arguments: c.function.arguments } })) },
            done: true, prompt_eval_count: 100, eval_count: 20,
          });
        }
        const oaCalls = calls.map((c) => ({ ...c, function: { name: c.function.name, arguments: typeof c.function.arguments === 'string' ? c.function.arguments : JSON.stringify(c.function.arguments) } }));
        return send({ choices: [{ message: { role: 'assistant', content, ...(oaCalls.length ? { tool_calls: oaCalls } : {}) } }], usage: { prompt_tokens: 100, completion_tokens: 20 } });
      }
      return send({ error: 'not found' }, 404);
    });
  });
  return new Promise((resolve) => server.listen(port, '127.0.0.1', () => resolve({ server, port: server.address().port, seen })));
}

module.exports = { start };
