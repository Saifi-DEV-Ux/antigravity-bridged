#!/usr/bin/env node
'use strict';
// Builds dist/arcwright-<version>.vsix from extension/ with no dependencies
// (a VSIX is a zip with a manifest). Install it in Antigravity IDE or VS Code:
//   antigravity-ide --install-extension dist/arcwright-<version>.vsix
//   node scripts/package-extension.js --install   (builds, then installs into Antigravity IDE)

const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');
const { buildVsix } = require('./vsix');

const root = path.join(__dirname, '..');
const built = buildVsix(path.join(root, 'extension'));
const out = path.join(root, 'dist', built.name);
fs.mkdirSync(path.dirname(out), { recursive: true });
fs.writeFileSync(out, built.data);
console.log(`Built ${path.relative(root, out)} (${built.count} files)`);

if (process.argv.includes('--install')) {
  const candidates = process.platform === 'win32'
    ? [path.join(process.env.LOCALAPPDATA || '', 'Programs', 'Antigravity IDE', 'bin', 'antigravity-ide.cmd')]
    : ['/usr/local/bin/antigravity-ide', path.join(os.homedir(), '.local', 'bin', 'antigravity-ide')];
  const cli = candidates.find((c) => fs.existsSync(c)) || 'antigravity-ide';
  // .cmd files need a shell on Windows; quote paths since both may contain spaces.
  const q = (s) => (process.platform === 'win32' ? `"${s}"` : s);
  const r = spawnSync(q(cli), ['--install-extension', q(out), '--force'], { stdio: 'inherit', shell: process.platform === 'win32' });
  process.exit(r.status || 0);
}
