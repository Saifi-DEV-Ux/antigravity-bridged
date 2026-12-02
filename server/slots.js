'use strict';
// Slots: a local model server runs one model on one GPU, so agents sent to it at the
// same time would only slow each other down (or run out of memory). Each run takes a
// slot for its server first, and waits while they are all taken. A slot is a lock file
// claimed with an exclusive create; one whose process is gone is taken back.

const fs = require('fs');
const path = require('path');

const STALE_MS = 12 * 60 * 60 * 1000;

function alive(pid) {
  try { process.kill(pid, 0); return true; } catch (e) { return e.code === 'EPERM'; }
}

// How many runs a server takes at once: 1 for local servers, 4 for a custom
// OpenAI-compatible endpoint (often a hosted API). AGB_LOCAL_CONCURRENCY overrides.
function limitFor(name) {
  const n = Number(process.env.AGB_LOCAL_CONCURRENCY);
  if (Number.isInteger(n) && n >= 1) return Math.min(n, 32);
  return name === 'openai' ? 4 : 1;
}

function tryTake(file) {
  try {
    fs.writeFileSync(file, JSON.stringify({ pid: process.pid, at: Date.now() }), { flag: 'wx' });
    return true;
  } catch (e) {
    if (e.code !== 'EEXIST') return false;
    let held = null; try { held = JSON.parse(fs.readFileSync(file, 'utf8')); } catch { /* being written */ }
    if (held && (!alive(held.pid) || Date.now() - held.at > STALE_MS)) {
      try { fs.rmSync(file, { force: true }); } catch { /* someone else took it back */ }
      return tryTake(file);
    }
    return false;
  }
}

// Waits for a free slot for `name`. Returns a release function, or null when
// `cancelled()` became true while waiting. onWait() is called once, when it has to wait.
async function acquire(dir, name, { onWait, cancelled, pollMs = 1500 } = {}) {
  fs.mkdirSync(dir, { recursive: true });
  const limit = limitFor(name);
  let waited = false;
  for (;;) {
    for (let i = 0; i < limit; i++) {
      const file = path.join(dir, `${name}-${i}.lock`);
      if (tryTake(file)) {
        let done = false;
        return () => { if (!done) { done = true; try { fs.rmSync(file, { force: true }); } catch { /* gone */ } } };
      }
    }
    if (!waited) { waited = true; if (onWait) onWait(); }
    if (cancelled && cancelled()) return null;
    await new Promise((r) => setTimeout(r, pollMs));
  }
}

module.exports = { acquire, limitFor };
