'use strict';
// Installs Arcwright for the current user:
//  - registers the MCP server in Claude Code (~/.claude.json, user scope)
//  - copies the skill to ~/.claude/skills/arcwright
// Usage: node scripts/install.js [--uninstall]

const fs = require('fs');
const path = require('path');
const os = require('os');

const NAME = 'arcwright';
const repo = path.resolve(__dirname, '..');
const home = os.homedir();
const claudeJson = path.join(home, '.claude.json');
const skillDest = path.join(home, '.claude', 'skills', NAME);
const uninstall = process.argv.includes('--uninstall');

const ok = (m) => console.log(`  [ok] ${m}`);
const warn = (m) => console.log(`  [!]  ${m}`);

function loadClaudeConfig() {
  if (!fs.existsSync(claudeJson)) return {};
  const raw = fs.readFileSync(claudeJson, 'utf8');
  try { return JSON.parse(raw); } catch (e) {
    throw new Error(`${claudeJson} is not valid JSON; fix or remove it first (${e.message})`);
  }
}

function saveClaudeConfig(cfg) {
  if (fs.existsSync(claudeJson)) fs.copyFileSync(claudeJson, `${claudeJson}.bak-${NAME}`);
  const tmp = `${claudeJson}.tmp-${NAME}`;
  fs.writeFileSync(tmp, JSON.stringify(cfg, null, 2));
  fs.renameSync(tmp, claudeJson);
}

function copyDir(src, dest) {
  fs.mkdirSync(dest, { recursive: true });
  for (const e of fs.readdirSync(src, { withFileTypes: true })) {
    const s = path.join(src, e.name), d = path.join(dest, e.name);
    if (e.isDirectory()) copyDir(s, d); else fs.copyFileSync(s, d);
  }
}

function main() {
  console.log(uninstall ? 'Uninstalling Arcwright' : 'Installing Arcwright');

  const major = Number(process.versions.node.split('.')[0]);
  if (major < 18) throw new Error(`Node 18+ is required (found ${process.versions.node}).`);

  const cfg = loadClaudeConfig();
  cfg.mcpServers ||= {};
  // Before the rename the bridge was installed as "antigravity-bridged".
  const legacySkill = path.join(home, '.claude', 'skills', 'antigravity-bridged');
  if (cfg.mcpServers['antigravity-bridged']) { delete cfg.mcpServers['antigravity-bridged']; ok('Removed the old "antigravity-bridged" MCP entry'); }
  if (fs.existsSync(legacySkill)) { fs.rmSync(legacySkill, { recursive: true, force: true }); ok('Removed the old "antigravity-bridged" skill'); }

  if (uninstall) {
    if (cfg.mcpServers[NAME]) { delete cfg.mcpServers[NAME]; saveClaudeConfig(cfg); ok('MCP server removed from Claude Code'); }
    else ok('MCP server was not registered');
    if (fs.existsSync(skillDest)) { fs.rmSync(skillDest, { recursive: true, force: true }); ok('Skill removed'); }
    console.log('\nDone. Restart Claude Code. Your projects\' .bridge folders were left as they are.');
    return;
  }

  // Antigravity CLI
  try {
    const { findAgy } = require(path.join(repo, 'server', 'bridge.js'));
    ok(`Antigravity CLI found: ${findAgy()}`);
  } catch (e) {
    warn(`${e.message}\n       The bridge is installed anyway; it works once agy is available.`);
  }

  cfg.mcpServers[NAME] = {
    type: 'stdio',
    command: 'node',
    args: [path.join(repo, 'server', 'index.js').split(path.sep).join('/')],
    env: {},
  };
  saveClaudeConfig(cfg);
  ok(`MCP server registered in ${claudeJson} (backup: .claude.json.bak-${NAME})`);

  copyDir(path.join(repo, 'skills', NAME), skillDest);
  ok(`Skill installed to ${skillDest}`);

  console.log(`\nDone. Restart Claude Code, then ask Claude something like:
  "Plan this feature and send it to Antigravity to implement."
Keep this folder where it is: Claude Code runs the server from ${repo}`);
}

try { main(); } catch (e) { console.error(`\nInstall failed: ${e.message}`); process.exit(1); }
