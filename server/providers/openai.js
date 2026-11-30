'use strict';
// OpenAI-compatible local servers, found automatically. Each known server is probed on
// its usual address (GET /v1/models); whatever answers is offered, with every model it
// serves. Model ids carry the server's prefix, for example lmstudio:<model>.
//
// Any address can be overridden, and a custom server added:
//   AGB_LMSTUDIO_URL, AGB_LLAMACPP_URL, AGB_VLLM_URL, AGB_JAN_URL, AGB_KOBOLDCPP_URL,
//   AGB_TEXTGEN_URL, AGB_GPT4ALL_URL   e.g. http://127.0.0.1:1234/v1
//   AGB_OPENAI_BASE_URL (+ AGB_OPENAI_API_KEY)   any other server, ids openai:<model>
//   AGB_LOCAL_CONTEXT_CHARS            conversation budget in characters (default 48000)
//
// Tool calling is tried natively; a server or model that refuses it is driven in text
// mode by the harness.

const { makeRun, getJson } = require('./chat');

const KNOWN = [
  { name: 'lmstudio', label: 'LM Studio', url: 'http://127.0.0.1:1234/v1' },
  { name: 'llamacpp', label: 'llama.cpp server', url: 'http://127.0.0.1:8080/v1' },
  { name: 'vllm', label: 'vLLM', url: 'http://127.0.0.1:8000/v1' },
  { name: 'jan', label: 'Jan', url: 'http://127.0.0.1:1337/v1' },
  { name: 'koboldcpp', label: 'KoboldCpp', url: 'http://127.0.0.1:5001/v1' },
  { name: 'textgen', label: 'text-generation-webui', url: 'http://127.0.0.1:5000/v1' },
  { name: 'gpt4all', label: 'GPT4All', url: 'http://127.0.0.1:4891/v1' },
  { name: 'openai', label: 'OpenAI-compatible server', url: null, env: 'AGB_OPENAI_BASE_URL', keyEnv: 'AGB_OPENAI_API_KEY' },
];

// Embedding and reranking models cannot act as agents.
const NOT_CHAT = /embed|rerank|bge-|e5-|nomic-embed|whisper|tts/i;

function makeServer(def) {
  const envName = def.env || `AGB_${def.name.toUpperCase()}_URL`;
  const baseUrl = () => (process.env[envName] || def.url || '').trim().replace(/\/+$/, '');
  const apiKey = () => (def.keyEnv && process.env[def.keyEnv]) || '';
  const auth = () => (apiKey() ? { authorization: `Bearer ${apiKey()}` } : {});
  let last = { ok: false, models: [], error: `${def.label} has not been checked yet.` };

  async function probe() {
    if (!baseUrl()) {
      last = { ok: false, models: [], error: `No ${def.label} is configured. Set ${envName} (for example http://127.0.0.1:1234/v1).` };
      return last;
    }
    try {
      const data = await getJson(`${baseUrl()}/models`, { headers: auth(), timeoutMs: 1500 });
      if (!data || !Array.isArray(data.data)) throw new Error('not an OpenAI-compatible model list');
      const models = data.data.map((m) => m && m.id).filter((id) => typeof id === 'string' && /^[\w.:/@-]{1,120}$/.test(id) && !id.startsWith('-') && !NOT_CHAT.test(id));
      last = { ok: true, models, error: null };
    } catch (e) {
      last = { ok: false, models: [], error: `${def.label} is not reachable at ${baseUrl()} (${e.cause?.code || e.message}). Start it, or set ${envName}.` };
    }
    return last;
  }

  return {
    name: def.name,
    label: def.label,
    available: () => last.ok,
    async unavailable() { const s = await probe(); return s.ok ? null : s.error; },
    async listModels() { const s = await probe(); return s.models.map((id) => ({ id, name: id })); },
    async modelsText() {
      const s = await probe();
      if (!s.ok) return `(${s.error})`;
      return s.models.length ? s.models.map((id) => `${def.name}:${id}\t${id} (${def.label})`).join('\n') : `(${def.label} lists no chat models; load one first)`;
    },
    run: makeRun(def.name, async () => ({
      api: 'openai', baseUrl: baseUrl(), apiKey: apiKey(), toolMode: 'native',
      maxContextChars: Number(process.env.AGB_LOCAL_CONTEXT_CHARS || process.env.AGB_OPENAI_CONTEXT_CHARS) || 48000,
    })),
  };
}

module.exports = { servers: KNOWN.map(makeServer), KNOWN };
