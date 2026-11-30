'use strict';
// Provider registry. A provider runs one task turn for a model and reports it as
// timeline events, so the console, the live map and the IDE extension work the same
// for every provider. Each provider module exports:
//   name, label
//   available()      true when it is set up here (may use the last check's answer)
//   unavailable()    why it cannot run here, or null (may return a Promise)
//   modelsText()     its models as plain text, for the antigravity_models tool (may return a Promise)
//   listModels()     Promise<[{ id, name }]>, for the console's model picker
//   run(ctx)         Promise<{ ok, status, conversation_id, response, usage,
//                    denied_actions, error, exit_code, streamed }>
// Model ids are `provider:model`; an id without a known provider prefix belongs to
// Antigravity, so every existing task and call keeps working.

const antigravity = require('./antigravity');
const ollama = require('./ollama');
const { servers } = require('./openai');

// Antigravity, Ollama, then every OpenAI-compatible local server the bridge knows
// (LM Studio, llama.cpp, vLLM, Jan, KoboldCpp, text-generation-webui, GPT4All) and a
// custom one. Local servers are found by probing their usual address.
const PROVIDERS = Object.fromEntries([antigravity, ollama, ...servers].map((p) => [p.name, p]));
const DEFAULT = antigravity;

function resolveModel(id) {
  const m = /^([a-z][a-z0-9-]*):(.+)$/.exec(String(id || ''));
  if (m && PROVIDERS[m[1]]) return { provider: PROVIDERS[m[1]], model: m[2] };
  return { provider: DEFAULT, model: id };
}

function all() { return Object.values(PROVIDERS); }

// Plain-text model list across providers, one section each. Providers that are not
// set up here are left out, except Antigravity, whose absence is worth saying.
async function modelsText() {
  // Probe all providers at once: closed local ports answer at once, so this stays quick.
  const parts = await Promise.all(all().map(async (p) => {
    const why = await p.unavailable();
    if (why && p !== DEFAULT) return null;
    let text = why ? `(${why})` : null;
    if (!text) { try { text = await p.modelsText(); } catch (e) { text = `(${e.message})`; } }
    const head = p === DEFAULT ? `${p.label} (use the id as is)` : `${p.label} (use the id with its "${p.name}:" prefix)`;
    return `${head}\n${text}`;
  }));
  const found = parts.filter(Boolean);
  if (found.length === 1) found.push('No local model server found (Ollama, LM Studio, llama.cpp, vLLM, Jan...). Start one to add local agents.');
  return found.join('\n\n');
}

// [{ id, name }] across providers; ids outside the default provider carry their prefix.
async function listModels() {
  const lists = await Promise.all(all().map(async (p) => {
    const list = await p.listModels().catch(() => []);
    return p === DEFAULT ? list : list.map((x) => ({ id: `${p.name}:${x.id}`, name: `${x.name} (${p.label})` }));
  }));
  return lists.flat();
}

module.exports = { resolveModel, all, modelsText, listModels, antigravity, ollama, servers };
