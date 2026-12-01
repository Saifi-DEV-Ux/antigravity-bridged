'use strict';
// Running a command for an agent or for a task's checks: with an environment cleared of
// secrets (Claude Code may hand the bridge API keys and tokens), and stopped with every
// process it started, not just the shell.

const { spawn, spawnSync } = require('child_process');

// Variables that look like credentials are not passed on.
const SECRET_NAME = /(TOKEN|SECRET|PASSWORD|PASSWD|PASSPHRASE|CREDENTIAL|API_?KEY|ACCESS_?KEY|PRIVATE_?KEY|AUTH|COOKIE|SESSION)/i;
const SECRET_PREFIX = /^(ANTHROPIC_|CLAUDE_CODE_OAUTH|OPENAI_|AWS_|AZURE_|GOOGLE_APPLICATION_CREDENTIALS|GCP_|GH_|GITHUB_|GITLAB_|NPM_TOKEN|HF_|HUGGING|AGB_OPENAI_API_KEY)/i;

function safeEnv(env = process.env) {
  const out = {};
  for (const [k, v] of Object.entries(env)) if (!SECRET_NAME.test(k) && !SECRET_PREFIX.test(k)) out[k] = v;
  return out;
}

// Stop a process and everything it started.
function killTree(child) {
  if (!child || !child.pid || child.exitCode !== null) return;
  if (process.platform === 'win32') {
    spawnSync('taskkill', ['/PID', String(child.pid), '/T', '/F'], { windowsHide: true, stdio: 'ignore' });
  } else {
    try { process.kill(-child.pid, 'SIGKILL'); } catch { try { child.kill('SIGKILL'); } catch { /* gone */ } }
  }
}

// Runs a shell command in cwd. Resolves to { code, output, timedOut, aborted, ms, error }.
function runCommand(command, { cwd, timeoutMs = 120000, signal, maxOutput = 200000 } = {}) {
  return new Promise((resolve) => {
    const started = Date.now();
    let child;
    try {
      // A process group on Unix, so the whole tree can be stopped.
      child = spawn(command, { cwd, shell: true, windowsHide: true, env: safeEnv(), detached: process.platform !== 'win32' });
    } catch (e) {
      resolve({ code: null, output: '', timedOut: false, aborted: false, ms: 0, error: e.message });
      return;
    }
    let output = '';
    let timedOut = false, aborted = false;
    const add = (d) => { if (output.length < maxOutput) output += d; };
    child.stdout.on('data', add);
    child.stderr.on('data', add);
    const timer = setTimeout(() => { timedOut = true; killTree(child); }, timeoutMs);
    const onAbort = () => { aborted = true; killTree(child); };
    if (signal) { if (signal.aborted) onAbort(); else signal.addEventListener('abort', onAbort); }
    const done = (res) => { clearTimeout(timer); signal?.removeEventListener('abort', onAbort); resolve({ ...res, ms: Date.now() - started }); };
    child.on('error', (e) => done({ code: null, output, timedOut, aborted, error: e.message }));
    child.on('close', (code) => done({ code, output, timedOut, aborted }));
  });
}

module.exports = { safeEnv, killTree, runCommand };
