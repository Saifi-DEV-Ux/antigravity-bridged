'use strict';
// Ollama provider: local models on this machine. Models are found automatically and
// only those that support tool calling are offered. Model ids: ollama:<name>, for
// example ollama:qwen3.5:9b.
//
// Environment:
//   OLLAMA_HOST          server address (default http://127.0.0.1:11434)
//   AGB_OLLAMA_NUM_CTX   context size in tokens (default 32768)
//   AGB_OLLAMA_THINK     "1" or "0" to force the model's thinking on or off

const { makeRun, getJson } = require('./chat');

function baseUrl() {
  let h = (process.env.OLLAMA_HOST || 'http://127.0.0.1:11434').trim();
  if (!/^https?:\/\//.test(h)) h = `http://${h}`;
  return h.replace(/\/+$/, '');
}

function numCtx() {
  const n = Number(process.env.AGB_OLLAMA_NUM_CTX);
  return Number.isFinite(n) && n >= 2048 ? Math.floor(n) : 32768;
}

function think() {
  const v = process.env.AGB_OLLAMA_THINK;
  return v === '1' ? true : v === '0' ? false : undefined;
}

// Discovery is network-bound, so availability is checked asynchronously; the last
// answer is cached for the synchronous checks.
let lastSeen = { at: 0, ok: false, error: 'Ollama has not been checked yet.' };

async function probe() {
  try {
    const tags = await getJson(`${baseUrl()}/api/tags`, { timeoutMs: 2500 });
    lastSeen = { at: Date.now(), ok: true, error: null, models: tags.models || [] };
  } catch (e) {
    lastSeen = { at: Date.now(), ok: false, error: `Ollama is not reachable at ${baseUrl()} (${e.cause?.code || e.message}). Start Ollama, or set OLLAMA_HOST.` };
  }
  return lastSeen;
}

async function unavailable() {
  const s = await probe();
  return s.ok ? null : s.error;
}

function available() { return lastSeen.ok; }

async function capabilities(model) {
  try { return (await getJson(`${baseUrl()}/api/show`, { method: 'POST', body: { model }, timeoutMs: 5000 })).capabilities || []; } catch { return []; }
}

// Every installed model that can chat, whatever its size or family. Models with native
// tool calling run in native mode; the others run in text mode. Embedding-only models
// are left out. [{ id, name, size, capabilities, toolMode }]
async function listModels() {
  const s = await probe();
  if (!s.ok) return [];
  const out = await Promise.all(s.models.filter((m) => m && typeof m.name === 'string' && /^[\w.:/@-]{1,120}$/.test(m.name) && !m.name.startsWith('-')).map(async (m) => {
    const caps = await capabilities(m.name);
    if (caps.length && !caps.includes('completion')) return null;
    const toolMode = caps.includes('tools') ? 'native' : 'text';
    const size = m.details?.parameter_size || '';
    return { id: m.name, name: `${m.name}${size ? `, ${size}` : ''}`, size, capabilities: caps, toolMode };
  }));
  return out.filter(Boolean);
}

async function modelsText() {
  const list = await listModels();
  if (!lastSeen.ok) return `(${lastSeen.error})`;
  if (!list.length) return '(no chat model installed; pull one with: ollama pull <model>)';
  return list.map((m) => `ollama:${m.id}\t${m.name} (${m.toolMode === 'native' ? 'tool calling' : 'text-mode tools: no native tool calling'}${m.capabilities.includes('thinking') ? ', thinking' : ''})`).join('\n');
}

module.exports = {
  name: 'ollama',
  label: 'Ollama (local)',
  available, unavailable, listModels, modelsText, probe,
  run: makeRun('ollama', async (model) => {
    const caps = await capabilities(model);
    return {
      api: 'ollama', baseUrl: baseUrl(), numCtx: numCtx(), think: caps.includes('thinking') ? think() : undefined,
      toolMode: caps.length && !caps.includes('tools') ? 'text' : 'native',
      // About 3 characters a token, minus room for the reply and the tool list.
      maxContextChars: Math.max(8000, Math.floor(numCtx() * 3 * 0.7)),
    };
  }),
};
