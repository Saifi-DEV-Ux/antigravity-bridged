'use strict';
// Session export: one self-contained HTML file for a task (its spec, every run and step,
// checks, Claude's follow-ups and reviews, merges and reverts), to attach to a pull
// request or share. File contents are never included, and absolute paths are cut down
// to project-relative ones (or "<path>").

const fs = require('fs');
const path = require('path');

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

function verbOf(tool) {
  const t = String(tool || '');
  if (/^(view_file|read_file)$/.test(t)) return 'Read';
  if (/^(write_to_file|write_file|create_file)$/.test(t)) return 'Wrote';
  if (/edit|replace/.test(t)) return 'Edited';
  if (/^(run_command|send_command_input)$/.test(t)) return 'Ran';
  if (/list_dir|find_by_name/.test(t)) return 'Listed';
  if (/search|grep/.test(t)) return 'Searched';
  return t || 'Step';
}

// Paths relative to the project (or its worktree); other absolute paths hidden.
function redactor(projectDir, extraRoots = []) {
  // Both the given path and its real one (macOS /var is /private/var), longest first.
  const real = (r) => { try { return fs.realpathSync.native(r); } catch { return r; } };
  const roots = [...new Set([projectDir, ...extraRoots].filter(Boolean).map((r) => path.resolve(r)).flatMap((r) => [r, real(r)]))].sort((x, y) => y.length - x.length);
  return (value) => {
    let s = String(value ?? '');
    for (const r of roots) {
      for (const form of [r, r.split(path.sep).join('/')]) {
        while (s.includes(form)) s = s.replace(form, '.');
      }
    }
    return s.replace(/[A-Za-z]:[\\/][^\s'"`]*|\/(?:Users|home|private|var|tmp)\/[^\s'"`]*/g, '<path>').replace(/^\.[\\/]/, '');
  };
}

function targetOf(params) {
  const p = params || {};
  return p.AbsolutePath || p.TargetFile || p.Path || p.File || p.FilePath || p.DirectoryPath || p.CommandLine || p.Query || '';
}

const clock = (sec) => { const s = Math.max(0, Math.round(sec)); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`; };

// events: the task's timeline events (trusted only); view: bridge.taskView(...).
function buildHtml({ projectDir, taskId, events, view, version }) {
  const wt = view.worktree && view.worktree.dir;
  const red = redactor(projectDir, wt ? [wt] : []);
  const parts = [];
  const runs = view.runs || [];
  const totalSec = runs.reduce((a, r) => a + (r.duration_seconds || 0), 0);
  const models = [...new Set(runs.map((r) => r.model))].join(', ');
  parts.push(`<header><h1>${esc(view.title)}</h1><p class="meta">${esc(taskId)}, ${esc(view.agent || 'Agent')}, ${esc(models || 'no run yet')}, ${esc(String(view.status).replace(/_/g, ' '))}, ${runs.length} run${runs.length === 1 ? '' : 's'}, ${clock(totalSec)}</p></header>`);
  let runStart = null;
  let reply = '';
  const flushReply = () => { if (reply.trim()) parts.push(`<div class="reply"><b>Agent</b><p>${esc(red(reply.trim())).replace(/\n/g, '<br>')}</p></div>`); reply = ''; };
  for (const e of events) {
    const off = runStart ? clock((Date.parse(e.ts) - runStart) / 1000) : '';
    if (e.actor === 'claude' && e.kind === 'spec') parts.push(`<section class="claude"><h2>Claude: spec</h2><pre>${esc(red(e.text))}</pre></section>`);
    else if (e.actor === 'claude' && e.kind === 'followup') parts.push(`<section class="claude"><h2>Claude: fixes requested</h2><pre>${esc(red(e.text))}</pre></section>`);
    else if (e.actor === 'claude' && e.kind === 'review') parts.push(`<section class="claude"><h2>Claude: review, ${e.verdict === 'approved' ? 'approved' : 'changes requested'}</h2>${e.text ? `<p>${esc(red(e.text))}</p>` : ''}</section>`);
    else if (e.kind === 'merge') parts.push(`<p class="note">${e.done ? `Merged into the project: ${esc([...(e.written || []), ...(e.merged || []), ...(e.deleted || []), ...(e.markers || [])].join(', ') || 'no changes')}` : `Merge stopped on conflicts: ${esc((e.conflicts || []).join(', '))}`}</p>`);
    else if (e.kind === 'revert') parts.push(`<p class="note">${e.discarded ? 'The copy was discarded.' : `Reverted: ${esc([...(e.restored || []), ...(e.removed || [])].join(', ') || 'nothing to put back')}`}</p>`);
    else if (e.actor === 'arcwright' && e.kind === 'check' && e.state !== 'ACTIVE') parts.push(`<p class="${e.state === 'PASSED' ? 'ok' : 'bad'}">Check ${esc(e.name)}: ${e.state === 'PASSED' ? 'passed' : e.timed_out ? 'timed out' : `failed (exit ${esc(e.exit_code)})`} <code>${esc(red(e.command))}</code></p>`);
    else if (e.actor === 'arcwright' && e.kind === 'autofix') parts.push(`<p class="note">Arcwright sent the failed checks (${esc((e.failed || []).join(', '))}) back to the agent.</p>`);
    else if (e.actor === 'antigravity') {
      if (e.kind === 'run_start') {
        flushReply();
        runStart = Date.parse(e.ts);
        const label = e.takeover_from ? `Takeover from ${esc(e.takeover_from)}` : e.run > 1 ? `Fix ${e.run - 1}` : 'Build';
        parts.push(`<section class="agent"><h2>${esc(view.agent || 'Agent')}: ${label} <small>${esc(e.model)}</small></h2>${e.model_reason ? `<p class="why">Why this model: ${esc(e.model_reason)}</p>` : ''}<ul>`);
      } else if (e.kind === 'wait') parts.push(`<li><span>${off}</span>Waited for ${esc(e.server)}</li>`);
      else if (e.kind === 'tool' && e.state !== 'ACTIVE') {
        const command = /^(run_command|send_command_input)$/.test(e.tool || '');
        const target = red(targetOf(e.params));
        parts.push(`<li class="${e.state === 'ERROR' ? 'bad' : ''}"><span>${off}</span>${esc(verbOf(e.tool))} <code>${esc((command ? target : target.replace(/\\/g, '/')).slice(0, 200))}</code>${e.state === 'ERROR' ? ' (failed)' : ''}</li>`);
      } else if (e.kind === 'text') reply += e.text || '';
      else if (e.kind === 'result' && !reply.trim() && typeof e.response === 'string') reply = e.response;
      else if (e.kind === 'run_end') {
        const ch = e.changes || {};
        const files = [...(ch.added || []), ...(ch.modified || []), ...(ch.deleted || [])].filter((f) => !String(f).startsWith('.bridge/'));
        parts.push(`</ul>`);
        flushReply();
        parts.push(`<p class="result ${e.status === 'done' ? 'ok' : 'bad'}">${e.status === 'done' ? 'Finished' : esc(e.status)} in ${clock(e.duration || 0)}${files.length ? `, files: ${esc(files.join(', '))}` : ', no project files changed'}${e.limit ? ` (usage limit of ${esc(e.limit.model)})` : ''}</p></section>`);
      }
    }
  }
  flushReply();
  const css = 'body{font:15px/1.55 system-ui,sans-serif;max-width:860px;margin:32px auto;padding:0 20px;color:#1d1f23;background:#fff}h1{font-size:22px;margin:0}h2{font-size:15px;margin:0 0 8px}h2 small{font-weight:400;color:#6b7280;margin-left:6px}.meta,.why,.note{color:#6b7280}section{border:1px solid #e5e7eb;border-radius:8px;padding:14px 16px;margin:14px 0}section.claude h2{color:#7c3aed}section.agent h2{color:#2563eb}pre{white-space:pre-wrap;margin:0;font:13px/1.5 ui-monospace,monospace}ul{list-style:none;padding:0;margin:0}li{padding:3px 0}li span{display:inline-block;width:52px;color:#9ca3af;font-variant-numeric:tabular-nums}code{font:13px ui-monospace,monospace}.ok{color:#15803d}.bad{color:#b91c1c}.reply{margin:8px 0}footer{color:#9ca3af;font-size:13px;margin-top:28px}@media (prefers-color-scheme:dark){body{background:#16181d;color:#e5e7eb}section{border-color:#2a2e36}}';
  return `<!doctype html>\n<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${esc(view.title)} (Arcwright)</title><style>${css}</style></head><body>\n${parts.join('\n')}\n<footer>Exported from Arcwright ${esc(version)} on ${esc(new Date().toISOString().slice(0, 10))}. File contents are not included; paths are relative to the project.</footer></body></html>\n`;
}

// The task's events from the live timeline (and the previous one, if it rolled over).
function taskEvents(timelineFile, taskId, trusted) {
  const out = [];
  for (const f of [timelineFile.replace(/\.ndjson$/, '.1.ndjson'), timelineFile]) {
    let text = ''; try { text = fs.readFileSync(f, 'utf8'); } catch { continue; }
    for (const line of text.split('\n')) { let e; try { e = JSON.parse(line); } catch { continue; } if (e && e.task === taskId && trusted(e)) out.push(e); }
  }
  return out;
}

module.exports = { buildHtml, taskEvents, redactor };
