'use strict';
// Checkpoints: before and after every run, the state of the project's files is saved
// as a private git commit (refs/arcwright/...), without touching the user's index,
// branch or working tree. That gives each task real line diffs and a safe rollback.
// Needs the project to be inside a git repository; otherwise runs go on without.
//
// What is saved: tracked files with their current content, and untracked files that are
// not ignored (up to a size and count), never .bridge/.

const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');

const MAX_UNTRACKED = 2000;
const MAX_UNTRACKED_BYTES = 5 * 1024 * 1024;
const TIMEOUT = 30000;
const ID = { GIT_AUTHOR_NAME: 'Arcwright', GIT_AUTHOR_EMAIL: 'arcwright@localhost', GIT_COMMITTER_NAME: 'Arcwright', GIT_COMMITTER_EMAIL: 'arcwright@localhost' };

function disabled() { return Boolean(process.env.AGB_NO_CHECKPOINTS && process.env.AGB_NO_CHECKPOINTS !== '0'); }

// git in cwd; returns { ok, out (string or Buffer), err }.
function git(cwd, args, { env, input, raw } = {}) {
  // None of the commands used here run hooks.
  const r = spawnSync('git', ['-c', 'core.quotepath=off', ...args], {
    cwd, env: { ...process.env, ...env, GIT_TERMINAL_PROMPT: '0' }, input, timeout: TIMEOUT, windowsHide: true,
    encoding: raw ? 'buffer' : 'utf8', maxBuffer: 64 * 1024 * 1024,
  });
  return { ok: r.status === 0, out: raw ? r.stdout : String(r.stdout || '').trim(), err: String(r.stderr || '').trim() };
}

// The repository around projectDir: { top, prefix, gitDir }, or null.
function repoOf(projectDir) {
  const r = git(projectDir, ['rev-parse', '--show-toplevel', '--show-prefix', '--absolute-git-dir']);
  if (!r.ok) return null;
  const [top, prefix, gitDir] = r.out.split(/\r?\n/);
  if (!top || !gitDir) return null;
  return { top, prefix: prefix || '', gitDir };
}

// Saves the project's files; returns the commit id, or null when it cannot.
function save(projectDir, taskId, runN, when, { always = false } = {}) {
  if (disabled() && !always) return null;
  const repo = repoOf(projectDir);
  if (!repo) return null;
  const index = path.join(repo.gitDir, `arcwright-index-${process.pid}-${Date.now()}`);
  try {
    // Start from the user's index, so only changed files are hashed again.
    try { fs.copyFileSync(path.join(repo.gitDir, 'index'), index); } catch { /* no index yet */ }
    const env = { GIT_INDEX_FILE: index };
    const scope = ['--', '.', ':(exclude).bridge'];
    if (!git(projectDir, ['add', '-u', ...scope], { env }).ok) return null;
    // Installed dependencies are never part of a checkpoint, even when not ignored.
    const others = git(projectDir, ['ls-files', '-z', '--others', '--exclude-standard', ...scope, ':(exclude)node_modules', ':(exclude)**/node_modules']);
    if (others.ok && others.out) {
      const files = others.out.split('\0').filter(Boolean).filter((f) => {
        try { return fs.statSync(path.join(projectDir, f)).size <= MAX_UNTRACKED_BYTES; } catch { return false; }
      }).slice(0, MAX_UNTRACKED);
      if (files.length) git(projectDir, ['add', '--pathspec-from-file=-', '--pathspec-file-nul'], { env, input: files.join('\0') });
    }
    const tree = git(projectDir, ['write-tree'], { env });
    if (!tree.ok || !/^[0-9a-f]{40,64}$/.test(tree.out)) return null;
    const commit = git(projectDir, ['commit-tree', tree.out, '-m', `arcwright ${taskId} run ${runN} ${when}`], { env: ID });
    if (!commit.ok || !/^[0-9a-f]{40,64}$/.test(commit.out)) return null;
    // A ref keeps the commit from being garbage-collected.
    git(projectDir, ['update-ref', `refs/arcwright/${taskId}/run${runN}-${when}`, commit.out]);
    return commit.out;
  } catch { return null; } finally {
    try { fs.rmSync(index, { force: true }); } catch { /* gone */ }
  }
}

// Lines added and removed per project file between two checkpoints:
// { 'src/a.js': { added, removed } } (binary files: added/removed null).
function numstat(projectDir, from, to, files) {
  const repo = repoOf(projectDir);
  if (!repo || !from || !to || !files.length) return {};
  const r = git(repo.top, ['diff', '--numstat', '--no-renames', from, to, '--', ...files.map((f) => repo.prefix + f)]);
  const out = {};
  if (!r.ok) return out;
  for (const line of r.out.split(/\r?\n/)) {
    const m = /^(\d+|-)\t(\d+|-)\t(.+)$/.exec(line);
    if (!m) continue;
    const rel = m[3].startsWith(repo.prefix) ? m[3].slice(repo.prefix.length) : m[3];
    out[rel] = { added: m[1] === '-' ? null : Number(m[1]), removed: m[2] === '-' ? null : Number(m[2]) };
  }
  return out;
}

// The blob id of a file in a checkpoint, or null when it is not there.
function blobAt(repo, commit, file) {
  const r = git(repo.top, ['rev-parse', '--verify', '--quiet', `${commit}:${repo.prefix}${file}`]);
  return r.ok && r.out ? r.out : null;
}

// Puts files back as they were at `base`. A file that changed after `latest` (someone
// edited it since the task) is skipped unless force. Returns { restored, removed, skipped }.
// A check for files Arcwright may write in a project: inside it, outside .bridge and
// .git, never through a link.
function writableIn(projectDir) {
  const real = (p) => (fs.realpathSync.native || fs.realpathSync)(p);
  const root = real(projectDir);
  return (abs) => {
    const rel = path.relative(projectDir, abs);
    if (!rel || rel.startsWith('..') || path.isAbsolute(rel)) return false;
    const top = rel.split(path.sep)[0].toLowerCase();
    if (top === '.bridge' || top === '.git') return false;
    try { if (fs.lstatSync(abs).isSymbolicLink()) return false; } catch { /* not there */ }
    let dir = path.dirname(abs);
    while (!fs.existsSync(dir)) dir = path.dirname(dir);
    const r = path.relative(root, real(dir));
    return !r.startsWith('..') && !path.isAbsolute(r);
  };
}

function restore(projectDir, base, latest, files, { force = false } = {}) {
  const repo = repoOf(projectDir);
  if (!repo) throw new Error('Rollback needs the project to be in a git repository.');
  const out = { restored: [], removed: [], skipped: [] };
  const inside = writableIn(projectDir);
  for (const f of files) {
    const abs = path.join(projectDir, f);
    if (typeof f !== 'string' || !inside(abs)) { out.skipped.push(String(f)); continue; }
    const exists = fs.existsSync(abs);
    if (!force) {
      const now = exists ? git(repo.top, ['hash-object', `--path=${repo.prefix}${f}`, abs]).out : null;
      const after = latest ? blobAt(repo, latest, f) : null;
      if ((now || null) !== (after || null)) { out.skipped.push(f); continue; }
    }
    const before = blobAt(repo, base, f);
    if (!before) {
      if (exists) { fs.rmSync(abs, { force: true }); out.removed.push(f); }
      continue;
    }
    // As git would check it out (line endings and filters applied).
    const content = git(repo.top, ['cat-file', '--filters', `${base}:${repo.prefix}${f}`], { raw: true });
    if (!content.ok) { out.skipped.push(f); continue; }
    fs.mkdirSync(path.dirname(abs), { recursive: true });
    fs.writeFileSync(abs, content.out);
    out.restored.push(f);
  }
  return out;
}

module.exports = { save, numstat, restore, repoOf, disabled, git, blobAt, writableIn };
