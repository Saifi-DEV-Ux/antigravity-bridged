'use strict';
// Usage limits. When a run fails because its model is out of quota or rate limited,
// the bridge says so plainly (instead of a bare "failed"), sets the model aside until
// it should be back, and tells Claude to continue the task on another model rather than
// doing it itself.

// What providers print when a model's quota is used up (Antigravity's own messages
// first, then the usual API wording).
const QUOTA = /usage limit reached|individual quota reached|quota (?:has been )?(?:exhausted|exceeded|reached|used up)|\bQUOTA_EXHAUSTED\b|\bRESOURCE_EXHAUSTED\b|insufficient[_ ]quota|exceeded your (?:current )?quota|out of (?:credits|quota)|(?:monthly|daily|weekly) limit (?:reached|exceeded)/i;
// Short-lived limits: too many requests, or the service is overloaded.
const RATE = /\bRATE_LIMIT(?:ED|_EXCEEDED)?\b|rate[ -]?limit(?:ed| exceeded| reached)|too many requests|\bHTTP 429\b|answered 429\b|status(?: code)?[ :=]+429\b|high traffic|\boverloaded\b/i;
// Look-alikes that are not about the model.
const NOT_MODEL = /(?:disk|file|storage) quota|image generation quota|github api rate limit|secondary rate limit/i;

const HOUR = 60 * 60 * 1000;
const MINUTE = 60 * 1000;
// How long a model is set aside when the provider does not say: quotas usually come
// back within hours, rate limits within minutes. Both can be changed.
const QUOTA_MS = (Number(process.env.AGB_LIMIT_QUOTA_MINUTES) || 300) * MINUTE;
const RATE_MS = (Number(process.env.AGB_LIMIT_RATE_MINUTES) || 10) * MINUTE;

// "try again in 3 hours", "retry after 90 seconds", "resets in 45m".
function retryAfterMs(text) {
  const m = /(?:try again|retry|resets?|available again|back)\s+(?:in|after)\s+(?:about\s+)?(\d+(?:\.\d+)?)\s*(s|sec|secs|seconds?|m|min|mins|minutes?|h|hr|hrs|hours?)\b/i.exec(text);
  if (!m) return null;
  const n = Number(m[1]);
  const unit = m[2][0].toLowerCase();
  const ms = unit === 'h' ? n * HOUR : unit === 'm' ? n * MINUTE : n * 1000;
  return ms > 0 && ms <= 7 * 24 * HOUR ? ms : null;
}

// texts: what the provider reported for a failed run (its error, status, stderr...).
// Returns { kind: 'quota' | 'rate', message, until } or null.
function detect(texts, now = Date.now()) {
  const lines = texts.filter((t) => typeof t === 'string' && t).join('\n').split(/\r?\n/);
  let hit = null;
  for (const line of lines) {
    if (NOT_MODEL.test(line)) continue;
    const kind = QUOTA.test(line) ? 'quota' : RATE.test(line) ? 'rate' : null;
    if (!kind) continue;
    // A quota message wins over a rate-limit one: it lasts longer.
    if (!hit || (kind === 'quota' && hit.kind === 'rate')) hit = { kind, line };
  }
  if (!hit) return null;
  const message = hit.line.replace(/[\u0000-\u001f\u007f]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 240);
  const after = retryAfterMs(lines.join(' ')) || (hit.kind === 'quota' ? QUOTA_MS : RATE_MS);
  return { kind: hit.kind, message, until: new Date(now + after).toISOString() };
}

// Antigravity's levels of one model share its quota (claude-opus-5-5-high and
// claude-opus-5-5-low), so a limit is kept for the whole model.
function limitKey(model) {
  const id = String(model || '');
  if (/^[a-z][a-z0-9-]*:/.test(id)) return id; // provider-prefixed: one id, one limit
  return id.replace(/-(?:low|medium|high|xhigh|max|thinking|fast)$/i, '');
}

const kindText = (kind) => (kind === 'quota' ? 'quota used up' : 'rate limited');

module.exports = { detect, limitKey, kindText, retryAfterMs };
