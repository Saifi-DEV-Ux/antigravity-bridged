'use strict';
// Runs one task's acceptance check against a project folder, in its own process so
// the project's modules load fresh.
//   node bench/check.js <task id> <project dir>
// Exit 0 = pass; exit 1 = fail, with the reason on stdout.

const fs = require('fs');
const os = require('os');
const path = require('path');
const assert = require('assert');
const { spawnSync } = require('child_process');
const tasks = require('./tasks');

const temps = [];
const helpers = {
  read(dir, f) {
    const p = path.join(dir, f);
    if (!fs.existsSync(p)) throw new Error(`${f} does not exist`);
    return fs.readFileSync(p, 'utf8');
  },
  load(dir, f) {
    const p = path.join(dir, f);
    if (!fs.existsSync(p)) throw new Error(`${f} does not exist`);
    try { return require(p); } catch (e) { throw new Error(`${f} does not load: ${e.message}`); }
  },
  run(dir, args) {
    const r = spawnSync(process.execPath, args, { cwd: dir, encoding: 'utf8', timeout: 20000, windowsHide: true });
    return { code: r.status, stdout: r.stdout || '', stderr: r.stderr || (r.error ? r.error.message : '') };
  },
  // A copy of the project with some files replaced, to check that tests catch bugs.
  mutate(dir, files) {
    const copy = fs.mkdtempSync(path.join(os.tmpdir(), 'agb-bench-mut-'));
    temps.push(copy);
    fs.cpSync(dir, copy, { recursive: true, filter: (src) => !src.includes(`${path.sep}.bridge`) });
    for (const [f, text] of Object.entries(files)) fs.writeFileSync(path.join(copy, f), text);
    return copy;
  },
  temp(name, text) {
    const d = fs.mkdtempSync(path.join(os.tmpdir(), 'agb-bench-tmp-'));
    temps.push(d);
    const p = path.join(d, name);
    fs.writeFileSync(p, text);
    return p;
  },
  ok(cond, msg) { if (!cond) throw new Error(msg); },
  deepEq(got, want, label) {
    try { assert.deepStrictEqual(got, want); } catch { throw new Error(`${label} gave ${JSON.stringify(got)}, expected ${JSON.stringify(want)}`); }
  },
  throwsMsg(fn, message, label) {
    let err = null;
    try { fn(); } catch (e) { err = e; }
    if (!err) throw new Error(`${label} should throw "${message}"`);
    if (err.message !== message) throw new Error(`${label} threw "${err.message}", expected "${message}"`);
  },
  unchanged(dir, f, original) {
    const now = helpers.read(dir, f).replace(/\r\n/g, '\n');
    if (now !== original.replace(/\r\n/g, '\n')) throw new Error(`${f} was changed, but the task said not to`);
  },
};

(async () => {
  const [id, dir] = process.argv.slice(2);
  const t = tasks.find((x) => x.id === id);
  if (!t) { console.log(`unknown task ${id}`); process.exit(2); }
  try {
    await t.check(path.resolve(dir), helpers);
    console.log('pass');
    process.exitCode = 0;
  } catch (e) {
    console.log(e.message);
    process.exitCode = 1;
  } finally {
    for (const d of temps) fs.rmSync(d, { recursive: true, force: true });
  }
})();
