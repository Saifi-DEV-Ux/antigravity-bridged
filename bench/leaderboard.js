'use strict';
// Builds bench/LEADERBOARD.md from every full run in bench/results/*.json: which local
// models do Claude's delegated tasks best, on which hardware.
//   node bench/leaderboard.js

const fs = require('fs');
const path = require('path');

const RESULTS = path.join(__dirname, 'results');
const OUT = path.join(__dirname, 'LEADERBOARD.md');

function load(dir = RESULTS) {
  let names = [];
  try { names = fs.readdirSync(dir).filter((f) => f.endsWith('.json') && !f.endsWith('.partial.json')); } catch { return []; }
  const rows = [];
  for (const f of names) {
    let j; try { j = JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8')); } catch { continue; }
    const s = j && j.summary;
    if (!s || typeof s.model !== 'string' || !Number.isInteger(s.tasks) || !Number.isInteger(s.pass_first) || !Number.isInteger(s.pass)) continue;
    rows.push({ ...s, file: f.replace(/\.json$/, '') });
  }
  // Best first: first-try passes, then passes within follow-ups, then speed.
  return rows.sort((a, b) => (b.pass_first / b.tasks - a.pass_first / a.tasks) || (b.pass / b.tasks - a.pass / a.tasks) || (a.median_seconds - b.median_seconds));
}

const cell = (s) => String(s ?? '').replace(/\|/g, '/').replace(/[\r\n]+/g, ' ').slice(0, 140);

function build(dir = RESULTS, out = OUT) {
  const rows = load(dir);
  const lines = [
    '# Local model leaderboard',
    '',
    'How well local models do the small, precisely specified coding tasks Claude delegates to them through Arcwright: 12 real tasks, each with an automatic acceptance check (see [README](README.md)). Every run is on the submitter\'s own machine.',
    '',
    'Add yours: `npm run bench -- --model <id> --submit`, then open the link it prints (GitHub turns it into a pull request).',
    '',
    '| Rank | Model | First try | Within follow-ups | Median per task | Hardware | Date |',
    '| --- | --- | --- | --- | --- | --- | --- |',
    ...rows.map((r, i) => `| ${i + 1} | [\`${cell(r.model)}\`](results/${encodeURIComponent(r.file)}.md) | ${r.pass_first}/${r.tasks} | ${r.pass}/${r.tasks} | ${r.median_seconds} s | ${cell(r.hardware)} | ${cell(r.date)} |`),
    '',
  ];
  if (!rows.length) lines.splice(lines.length - 1, 0, '| | No results yet | | | | | |');
  fs.writeFileSync(out, lines.join('\n'));
  return rows.length;
}

if (require.main === module) console.log(`Leaderboard: ${build()} result(s) in ${path.relative(process.cwd(), OUT)}`);
module.exports = { build, load };
