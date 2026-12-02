'use strict';
// Worktrees: a task can work in its own copy of the project (a git worktree on a branch
// arcwright/<task>), made from the project as it is when the task starts, uncommitted
// changes included. The project itself is untouched until Claude approves the task;
// then the task's changes are merged in, file by file, with a three-way merge when the
// project changed meanwhile.

const fs = require('fs');
const path = require('path');
const os = require('os');
const cp = require('./checkpoints');

const TASK_FILE = (taskId, f) => f.startsWith(`${taskId}.`) && /\.md$/.test(f);

// Creates the worktree. Returns { dir, work, branch, base }: dir is the worktree's root,
// work the project folder inside it (they differ when the project is a subfolder of its
// repository), base the commit it starts from.
function create(projectDir, taskId) {
  const repo = cp.repoOf(projectDir);
  if (!repo) throw new Error('A task in its own copy (isolation "worktree") needs the project to be in a git repository.');
  const base = cp.save(projectDir, taskId, 0, 'base', { always: true });
  if (!base) throw new Error('Could not save the project\'s current state for the worktree.');
  const dir = path.join(projectDir, '.bridge', 'worktrees', taskId);
  const branch = `arcwright/${taskId}`;
  fs.mkdirSync(path.dirname(dir), { recursive: true });
  const r = cp.git(repo.top, ['worktree', 'add', '-q', '-B', branch, dir, base]);
  if (!r.ok) throw new Error(`Could not create the worktree: ${r.err.slice(0, 300)}`);
  const work = path.join(dir, repo.prefix);
  // Installed dependencies are not in git: link them, so builds and checks run.
  const deps = path.join(projectDir, 'node_modules');
  const link = path.join(work, 'node_modules');
  if (fs.existsSync(deps) && !fs.existsSync(link)) {
    try { fs.symlinkSync(deps, link, process.platform === 'win32' ? 'junction' : 'dir'); } catch { /* checks may need an install */ }
  }
  return { dir, work, branch, base };
}

// The task's spec, follow-ups and report go into the copy before a run...
function syncIn(projectDir, work, taskId) {
  for (const sub of ['tasks', 'reports']) {
    const from = path.join(projectDir, '.bridge', sub);
    const to = path.join(work, '.bridge', sub);
    fs.mkdirSync(to, { recursive: true });
    let names = [];
    try { names = fs.readdirSync(from); } catch { continue; }
    for (const f of names) if (TASK_FILE(taskId, f)) fs.copyFileSync(path.join(from, f), path.join(to, f));
  }
}
// ...and its report comes back after.
function syncOut(projectDir, work, taskId) {
  const from = path.join(work, '.bridge', 'reports', `${taskId}.md`);
  if (fs.existsSync(from)) {
    fs.mkdirSync(path.join(projectDir, '.bridge', 'reports'), { recursive: true });
    fs.copyFileSync(from, path.join(projectDir, '.bridge', 'reports', `${taskId}.md`));
  }
}

// Brings the task's changes (from `base` to `after`) into the project.
// onConflict: 'stop' (leave conflicting files as they are), 'markers' (write git's
// conflict markers), 'theirs' (take the agent's version).
// Returns { written, deleted, merged, conflicts, markers, skipped }.
function merge(projectDir, base, after, files, { onConflict = 'stop' } = {}) {
  const repo = cp.repoOf(projectDir);
  if (!repo) throw new Error('The project is no longer in a git repository.');
  const inside = cp.writableIn(projectDir);
  const blob = (commit, f) => cp.blobAt(repo, commit, f);
  const content = (commit, f) => {
    const r = cp.git(repo.top, ['cat-file', '--filters', `${commit}:${repo.prefix}${f}`], { raw: true });
    if (!r.ok) throw new Error(`Could not read ${f} from the task's copy.`);
    return r.out;
  };
  const out = { written: [], deleted: [], merged: [], conflicts: [], markers: [], skipped: [] };
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'arcwright-merge-'));
  try {
    for (const f of files) {
      const abs = path.join(projectDir, f);
      if (typeof f !== 'string' || !inside(abs)) { out.skipped.push(String(f)); continue; }
      const b = blob(base, f), t = blob(after, f);
      const exists = fs.existsSync(abs);
      const o = exists ? cp.git(repo.top, ['hash-object', `--path=${repo.prefix}${f}`, abs]).out || null : null;
      if (o === t) continue; // the project already has the agent's version
      const write = () => { fs.mkdirSync(path.dirname(abs), { recursive: true }); fs.writeFileSync(abs, content(after, f)); };
      if (o === b) { // the project did not change this file: take the agent's version
        if (t) { write(); out.written.push(f); } else if (exists) { fs.rmSync(abs, { force: true }); out.deleted.push(f); }
        continue;
      }
      // Both sides changed it.
      let mergedText = null, conflicted = true;
      if (b && t && o) {
        const pb = path.join(tmp, 'base'), pt = path.join(tmp, 'theirs'), po = path.join(tmp, 'ours');
        fs.writeFileSync(pb, content(base, f)); fs.writeFileSync(pt, content(after, f)); fs.copyFileSync(abs, po);
        const r = cp.git(tmp, ['merge-file', '-p', '-L', 'project', '-L', 'task start', '-L', 'agent', 'ours', 'base', 'theirs'], { raw: true });
        // merge-file exits with the number of conflicts (negative on error).
        const binary = r.out && r.out.includes(0);
        if (!binary && r.out) { mergedText = r.out; conflicted = !r.ok; }
      }
      if (!conflicted) { fs.writeFileSync(abs, mergedText); out.merged.push(f); continue; }
      if (onConflict === 'theirs') {
        if (t) write(); else fs.rmSync(abs, { force: true });
        out.written.push(f);
      } else if (onConflict === 'markers' && mergedText) {
        fs.writeFileSync(abs, mergedText); out.markers.push(f);
      } else out.conflicts.push(f);
    }
  } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
  return out;
}

// Removes the worktree and its branch (the checkpoints keep the history).
function remove(projectDir, wt) {
  const repo = cp.repoOf(projectDir);
  if (!repo || !wt) return;
  // Unlink the dependencies link first: removing the copy must never reach the real folder.
  const link = path.join(wt.work || wt.dir, 'node_modules');
  try { if (fs.lstatSync(link).isSymbolicLink()) { try { fs.unlinkSync(link); } catch { fs.rmdirSync(link); } } } catch { /* none */ }
  cp.git(repo.top, ['worktree', 'remove', '--force', wt.dir]);
  try { fs.rmSync(wt.dir, { recursive: true, force: true }); } catch { /* gone */ }
  cp.git(repo.top, ['worktree', 'prune']);
  cp.git(repo.top, ['branch', '-D', wt.branch]);
}

module.exports = { create, syncIn, syncOut, merge, remove };
