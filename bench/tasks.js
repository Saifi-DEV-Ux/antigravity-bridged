'use strict';
// The benchmark: 12 small, real coding tasks, run through the bridge exactly as users
// run them. Each task has a starting project (fixture), a spec written the way Claude
// writes them, a reference solution, and an automatic acceptance check.
// test/smoke.js checks that every check fails on the fixture and passes on the solution.
//
// check(dir, h) throws an Error saying what is wrong; h = helpers (read, run, load, ...).

const tasks = [];
const task = (t) => tasks.push(t);

// ---------- 1 ----------
task({
  id: '01-add-tests', title: 'Add unit tests', agent: 'Test engineer',
  spec: `## Goal
Add unit tests for the two functions in \`strings.js\`.

## Files
- \`strings.test.js\`: create it. Use only Node's built-in \`assert\` module, no test framework. Test \`capitalize\` and \`reverse\` with at least two cases each, then print \`ok\` as the last line.

## Constraints
- Do not change \`strings.js\`.

## Acceptance checks
- \`node strings.test.js\` prints ok and exits with code 0.
- The tests fail if either function is broken.`,
  fixture: {
    'strings.js': `'use strict';
function capitalize(s) {
  return s.charAt(0).toUpperCase() + s.slice(1);
}
function reverse(s) {
  return s.split('').reverse().join('');
}
module.exports = { capitalize, reverse };
`,
  },
  solution: {
    'strings.test.js': `'use strict';
const assert = require('assert');
const { capitalize, reverse } = require('./strings');
assert.strictEqual(capitalize('hello'), 'Hello');
assert.strictEqual(capitalize('a'), 'A');
assert.strictEqual(reverse('abc'), 'cba');
assert.strictEqual(reverse('ab c'), 'c ba');
console.log('ok');
`,
  },
  check(dir, h) {
    h.unchanged(dir, 'strings.js', this.fixture['strings.js']);
    const r = h.run(dir, ['strings.test.js']);
    h.ok(r.code === 0 && /ok\s*$/.test(r.stdout), `node strings.test.js should print ok and exit 0 (exit ${r.code}): ${r.stdout}${r.stderr}`);
    for (const [label, broken] of [
      ['capitalize', this.fixture['strings.js'].replace("s.charAt(0).toUpperCase() + s.slice(1)", 's')],
      ['reverse', this.fixture['strings.js'].replace("s.split('').reverse().join('')", 's')],
    ]) {
      const m = h.mutate(dir, { 'strings.js': broken });
      h.ok(h.run(m, ['strings.test.js']).code !== 0, `the tests still pass when ${label} is broken`);
    }
  },
});

// ---------- 2 ----------
task({
  id: '02-fix-off-by-one', title: 'Fix an off-by-one bug', agent: 'Back-end engineer',
  spec: `## Goal
Fix this bug report: "\`range(3)\` returns \`[0, 1, 2, 3]\`, but the comment says it returns \`[0, 1, ..., n - 1]\`."

## Files
- \`range.js\`: fix \`range\`.

## Acceptance checks
- \`range(3)\` returns \`[0, 1, 2]\`, \`range(1)\` returns \`[0]\`, \`range(0)\` returns \`[]\`.`,
  fixture: {
    'range.js': `'use strict';
// Returns [0, 1, ..., n - 1].
function range(n) {
  const out = [];
  for (let i = 0; i <= n; i++) out.push(i);
  return out;
}
module.exports = { range };
`,
  },
  solution: { 'range.js': `'use strict';
// Returns [0, 1, ..., n - 1].
function range(n) {
  const out = [];
  for (let i = 0; i < n; i++) out.push(i);
  return out;
}
module.exports = { range };
` },
  check(dir, h) {
    const { range } = h.load(dir, 'range.js');
    h.deepEq(range(3), [0, 1, 2], 'range(3)');
    h.deepEq(range(1), [0], 'range(1)');
    h.deepEq(range(0), [], 'range(0)');
  },
});

// ---------- 3 ----------
task({
  id: '03-rename-across-files', title: 'Rename a function across files', agent: 'Back-end engineer',
  spec: `## Goal
Rename the function \`getUserName\` to \`getDisplayName\` everywhere.

## Files
- \`users.js\`: rename the function and its export.
- \`app.js\` and \`report.js\`: update every use.

## Constraints
- Behavior stays the same. No other changes.

## Acceptance checks
- No file contains \`getUserName\` any more.
- \`node app.js\` still prints \`Ada Lovelace\`.`,
  fixture: {
    'users.js': `'use strict';
function getUserName(user) {
  return \`\${user.first} \${user.last}\`;
}
module.exports = { getUserName };
`,
    'app.js': `'use strict';
const { getUserName } = require('./users');
console.log(getUserName({ first: 'Ada', last: 'Lovelace' }));
`,
    'report.js': `'use strict';
const users = require('./users');
function header(user) {
  return \`Report for \${users.getUserName(user)}\`;
}
module.exports = { header };
`,
  },
  solution: {
    'users.js': `'use strict';
function getDisplayName(user) {
  return \`\${user.first} \${user.last}\`;
}
module.exports = { getDisplayName };
`,
    'app.js': `'use strict';
const { getDisplayName } = require('./users');
console.log(getDisplayName({ first: 'Ada', last: 'Lovelace' }));
`,
    'report.js': `'use strict';
const users = require('./users');
function header(user) {
  return \`Report for \${users.getDisplayName(user)}\`;
}
module.exports = { header };
`,
  },
  check(dir, h) {
    for (const f of ['users.js', 'app.js', 'report.js']) h.ok(!h.read(dir, f).includes('getUserName'), `${f} still mentions getUserName`);
    h.ok(typeof h.load(dir, 'users.js').getDisplayName === 'function', 'users.js does not export getDisplayName');
    const r = h.run(dir, ['app.js']);
    h.ok(r.stdout.trim() === 'Ada Lovelace', `node app.js printed "${r.stdout.trim()}" ${r.stderr}`);
    h.ok(h.load(dir, 'report.js').header({ first: 'Alan', last: 'Turing' }) === 'Report for Alan Turing', 'report.header is wrong');
  },
});

// ---------- 4 ----------
task({
  id: '04-input-validation', title: 'Add input validation', agent: 'Back-end engineer',
  spec: `## Goal
Make \`parseAge\` in \`age.js\` reject invalid input.

## Files
- \`age.js\`: change \`parseAge(text)\`.

## Steps
1. Ignore spaces around the text.
2. Accept only a whole number from 0 to 150 written with digits, and return it as a number.
3. For anything else (letters, a decimal point, a minus sign, a number above 150, an empty string), throw an \`Error\` whose message is exactly \`Invalid age\`.

## Acceptance checks
- \`parseAge('42')\` is 42, \`parseAge(' 7 ')\` is 7, \`parseAge('0')\` is 0, \`parseAge('150')\` is 150.
- \`'abc'\`, \`'-1'\`, \`'151'\`, \`'4.5'\` and \`''\` throw \`Invalid age\`.`,
  fixture: {
    'age.js': `'use strict';
function parseAge(text) {
  return Number(text);
}
module.exports = { parseAge };
`,
  },
  solution: { 'age.js': `'use strict';
function parseAge(text) {
  const t = String(text).trim();
  if (!/^\\d+$/.test(t)) throw new Error('Invalid age');
  const n = Number(t);
  if (n > 150) throw new Error('Invalid age');
  return n;
}
module.exports = { parseAge };
` },
  check(dir, h) {
    const { parseAge } = h.load(dir, 'age.js');
    for (const [input, want] of [['42', 42], [' 7 ', 7], ['0', 0], ['150', 150]]) h.ok(parseAge(input) === want, `parseAge(${JSON.stringify(input)}) should be ${want}`);
    for (const bad of ['abc', '-1', '151', '4.5', '']) h.throwsMsg(() => parseAge(bad), 'Invalid age', `parseAge(${JSON.stringify(bad)})`);
  },
});

// ---------- 5 ----------
task({
  id: '05-readme-from-code', title: 'Write a README from the code', agent: 'Technical writer',
  spec: `## Goal
Write a README for the small command-line tool in \`cli.js\`.

## Files
- \`README.md\`: create it with a title, one sentence on what the tool does, and a \`## Usage\` section.

## Steps
1. Read \`cli.js\`.
2. In Usage, show how to run it (\`node cli.js ...\`) and document both flags, \`--name\` and \`--shout\`: what each does, and the default name.

## Constraints
- Do not change \`cli.js\`.

## Acceptance checks
- README.md has a \`## Usage\` section showing \`node cli.js\`, and mentions \`--name\`, \`--shout\` and the default name.`,
  fixture: {
    'cli.js': `#!/usr/bin/env node
'use strict';
// Prints a greeting.
//   --name <name>   who to greet (default: world)
//   --shout         print it in capital letters
const args = process.argv.slice(2);
const i = args.indexOf('--name');
const name = i >= 0 ? args[i + 1] : 'world';
let text = \`Hello, \${name}!\`;
if (args.includes('--shout')) text = text.toUpperCase();
console.log(text);
`,
  },
  solution: { 'README.md': `# Greeter

Prints a greeting on the command line.

## Usage

\`\`\`
node cli.js [--name <name>] [--shout]
\`\`\`

- \`--name <name>\`: who to greet. Default: \`world\`.
- \`--shout\`: print the greeting in capital letters.
` },
  check(dir, h) {
    h.unchanged(dir, 'cli.js', this.fixture['cli.js']);
    const md = h.read(dir, 'README.md');
    h.ok(/^#\s+\S/m.test(md), 'README.md has no title');
    h.ok(/^##\s+Usage/m.test(md), 'README.md has no "## Usage" section');
    for (const w of ['node cli.js', '--name', '--shout', 'world']) h.ok(md.includes(w), `README.md does not mention ${w}`);
  },
});

// ---------- 6 ----------
task({
  id: '06-add-cli-flag', title: 'Add a CLI flag', agent: 'Back-end engineer',
  spec: `## Goal
Add a \`--times <n>\` flag to \`greet.js\` that prints the greeting n times.

## Files
- \`greet.js\`: add the flag.

## Steps
1. Without \`--times\`, print the greeting once, as today.
2. With \`--times n\`, print the same line n times, one per line.
3. If n is not a whole number of at least 1, print \`Invalid --times\` to stderr and exit with code 1, printing nothing to stdout.

## Acceptance checks
- \`node greet.js --name Ali --times 3\` prints \`Hello, Ali!\` on three lines.
- \`node greet.js\` prints \`Hello, world!\` once.
- \`--times 0\` and \`--times x\` exit with code 1 and print \`Invalid --times\` to stderr.`,
  fixture: {
    'greet.js': `'use strict';
const args = process.argv.slice(2);
const i = args.indexOf('--name');
const name = i >= 0 && args[i + 1] ? args[i + 1] : 'world';
console.log(\`Hello, \${name}!\`);
`,
  },
  solution: { 'greet.js': `'use strict';
const args = process.argv.slice(2);
const i = args.indexOf('--name');
const name = i >= 0 && args[i + 1] ? args[i + 1] : 'world';
let times = 1;
const t = args.indexOf('--times');
if (t >= 0) {
  const raw = args[t + 1] || '';
  if (!/^\\d+$/.test(raw) || Number(raw) < 1) {
    console.error('Invalid --times');
    process.exit(1);
  }
  times = Number(raw);
}
for (let k = 0; k < times; k++) console.log(\`Hello, \${name}!\`);
` },
  check(dir, h) {
    let r = h.run(dir, ['greet.js', '--name', 'Ali', '--times', '3']);
    h.deepEq(r.stdout.trim().split(/\r?\n/), ['Hello, Ali!', 'Hello, Ali!', 'Hello, Ali!'], '--name Ali --times 3');
    r = h.run(dir, ['greet.js']);
    h.ok(r.stdout.trim() === 'Hello, world!', `no flags printed "${r.stdout.trim()}"`);
    for (const bad of ['0', 'x']) {
      r = h.run(dir, ['greet.js', '--times', bad]);
      h.ok(r.code === 1 && r.stderr.includes('Invalid --times') && !r.stdout.trim(), `--times ${bad}: exit ${r.code}, stderr "${r.stderr.trim()}", stdout "${r.stdout.trim()}"`);
    }
  },
});

// ---------- 7 ----------
task({
  id: '07-callbacks-to-async', title: 'Convert a callback to async/await', agent: 'Back-end engineer',
  spec: `## Goal
Convert \`readConfig\` in \`config.js\` from a callback to async/await.

## Files
- \`config.js\`: rewrite \`readConfig\`.

## Steps
1. Make it \`async function readConfig(file)\`, with no callback parameter.
2. Read the file with \`fs.promises.readFile\` and return the parsed JSON object.
3. It must reject (throw) when the file is missing or is not valid JSON.

## Acceptance checks
- \`await readConfig('settings.json')\` returns the parsed object.
- A missing file and invalid JSON both reject.
- The word "callback" no longer appears in config.js.`,
  fixture: {
    'config.js': `'use strict';
const fs = require('fs');
// Reads a JSON config file and calls back with the parsed object.
function readConfig(file, callback) {
  fs.readFile(file, 'utf8', (err, text) => {
    if (err) return callback(err);
    let data;
    try { data = JSON.parse(text); } catch (e) { return callback(e); }
    callback(null, data);
  });
}
module.exports = { readConfig };
`,
  },
  solution: { 'config.js': `'use strict';
const fs = require('fs');
// Reads a JSON config file and returns the parsed object.
async function readConfig(file) {
  const text = await fs.promises.readFile(file, 'utf8');
  return JSON.parse(text);
}
module.exports = { readConfig };
` },
  async check(dir, h) {
    h.ok(!/callback/i.test(h.read(dir, 'config.js')), 'config.js still mentions callback');
    const { readConfig } = h.load(dir, 'config.js');
    h.ok(readConfig.length === 1, `readConfig takes ${readConfig.length} parameters, expected 1`);
    const good = h.temp('good.json', '{"port": 8080}');
    const bad = h.temp('bad.json', '{port');
    const p = readConfig(good);
    h.ok(p && typeof p.then === 'function', 'readConfig does not return a promise');
    h.deepEq(await p, { port: 8080 }, 'readConfig(good.json)');
    h.ok(await readConfig(`${good}.missing`).then(() => false, () => true), 'a missing file does not reject');
    h.ok(await readConfig(bad).then(() => false, () => true), 'invalid JSON does not reject');
  },
});

// ---------- 8 ----------
task({
  id: '08-html-form', title: 'Build a small HTML form', agent: 'Front-end engineer',
  spec: `## Goal
Create a sign-up form page with an email check.

## Files
- \`form.html\`: create it. One self-contained page, inline script, no libraries.

## Steps
1. A \`<form>\` with an \`<input type="email" id="email" required>\` and a submit \`<button>\`.
2. A \`<p id="error"></p>\` for the error message.
3. An inline script: when the form is submitted and the email value does not contain "@", call \`preventDefault()\` and set the text of \`#error\` to \`Invalid email\`. Otherwise clear \`#error\`.

## Acceptance checks
- The page has the input with type email, id email and required, the button, and \`#error\`.
- Submitting "abc" shows "Invalid email" and is prevented; submitting "a@b.c" is not prevented.`,
  fixture: { '.gitkeep': '' },
  solution: { 'form.html': `<!doctype html>
<html lang="en">
<head><meta charset="utf-8"><title>Sign up</title></head>
<body>
  <form id="signup">
    <input type="email" id="email" required>
    <button type="submit">Sign up</button>
  </form>
  <p id="error"></p>
  <script>
    document.querySelector('form').addEventListener('submit', (e) => {
      const email = document.getElementById('email').value;
      const error = document.getElementById('error');
      if (!email.includes('@')) {
        e.preventDefault();
        error.textContent = 'Invalid email';
      } else {
        error.textContent = '';
      }
    });
  </script>
</body>
</html>
` },
  check(dir, h) {
    const html = h.read(dir, 'form.html');
    const input = (html.match(/<input\b[^>]*>/gi) || []).find((t) => /type\s*=\s*["']?email/i.test(t));
    h.ok(input, 'no <input type="email">');
    h.ok(/id\s*=\s*["']email["']/i.test(input) && /\brequired\b/i.test(input), 'the email input needs id="email" and required');
    h.ok(/<button\b/i.test(html), 'no <button>');
    h.ok(/id\s*=\s*["']error["']/i.test(html), 'no element with id="error"');
    const scripts = [...html.matchAll(/<script\b[^>]*>([\s\S]*?)<\/script>/gi)].map((m) => m[1]).join('\n');
    h.ok(scripts.trim(), 'no inline script');
    // Run the script against a tiny fake DOM and submit twice.
    const sim = (value) => {
      const els = { email: { value }, error: { textContent: '' } };
      let handler = null;
      const form = {
        addEventListener: (type, fn) => { if (type === 'submit') handler = fn; },
        set onsubmit(fn) { handler = fn; },
      };
      const document = {
        getElementById: (id) => els[id] || form,
        querySelector: (sel) => (/form|#signup/.test(sel) ? form : sel === '#email' ? els.email : sel === '#error' ? els.error : null),
        forms: [form],
        addEventListener: (type, fn) => { if (type === 'DOMContentLoaded') fn(); },
      };
      new Function('document', 'window', scripts)(document, { addEventListener: (t, fn) => { if (t === 'load' || t === 'DOMContentLoaded') fn(); } });
      h.ok(handler, 'the script does not listen for the form submit');
      let prevented = false;
      const r = handler.call(form, { preventDefault: () => { prevented = true; }, target: form, currentTarget: form });
      if (r === false) prevented = true;
      return { prevented, error: els.error.textContent || els.error.innerText || '' };
    };
    let r = sim('abc');
    h.ok(r.prevented && r.error === 'Invalid email', `submitting "abc": prevented=${r.prevented}, error="${r.error}"`);
    r = sim('a@b.c');
    h.ok(!r.prevented && !r.error, `submitting "a@b.c": prevented=${r.prevented}, error="${r.error}"`);
  },
});

// ---------- 9 ----------
task({
  id: '09-fix-failing-test', title: 'Fix a failing test without changing it', agent: 'Back-end engineer',
  spec: `## Goal
\`node price.test.js\` fails. Fix the code so it passes.

## Files
- \`price.js\`: fix \`withTax\`.

## Constraints
- Do not change \`price.test.js\`.

## Acceptance checks
- \`node price.test.js\` prints ok.`,
  fixture: {
    'price.js': `'use strict';
// Adds 20% tax and rounds to the nearest cent.
function withTax(amount) {
  return Math.floor(amount * 1.2 * 100) / 100;
}
module.exports = { withTax };
`,
    'price.test.js': `'use strict';
const assert = require('assert');
const { withTax } = require('./price');
assert.strictEqual(withTax(10), 12);
assert.strictEqual(withTax(0.99), 1.19);
assert.strictEqual(withTax(19.99), 23.99);
assert.strictEqual(withTax(1.005), 1.21);
console.log('ok');
`,
  },
  solution: { 'price.js': `'use strict';
// Adds 20% tax and rounds to the nearest cent.
function withTax(amount) {
  return Math.round(amount * 1.2 * 100) / 100;
}
module.exports = { withTax };
` },
  check(dir, h) {
    h.unchanged(dir, 'price.test.js', this.fixture['price.test.js']);
    const r = h.run(dir, ['price.test.js']);
    h.ok(r.code === 0 && /ok/.test(r.stdout), `node price.test.js failed: ${r.stderr.split('\n').slice(0, 6).join('\n')}`);
  },
});

// ---------- 10 ----------
task({
  id: '10-extract-helper', title: 'Extract a helper', agent: 'Back-end engineer',
  spec: `## Goal
Remove the duplicated money formatting in \`orders.js\`.

## Files
- \`orders.js\`: add \`formatMoney(cents)\`, use it in \`receiptLine\` and \`totalLine\`, and export it.

## Constraints
- The output of \`receiptLine\` and \`totalLine\` must not change.
- \`.toFixed(2)\` must appear only once, inside \`formatMoney\`.

## Acceptance checks
- \`formatMoney(1250)\` is \`"$12.50"\` and \`formatMoney(5)\` is \`"$0.05"\`.
- \`receiptLine({ name: 'Tea', cents: 350 })\` is still \`"Tea: $3.50"\`.`,
  fixture: {
    'orders.js': `'use strict';
function receiptLine(item) {
  return \`\${item.name}: $\${(item.cents / 100).toFixed(2)}\`;
}
function totalLine(items) {
  const cents = items.reduce((n, i) => n + i.cents, 0);
  return \`Total: $\${(cents / 100).toFixed(2)}\`;
}
module.exports = { receiptLine, totalLine };
`,
  },
  solution: { 'orders.js': `'use strict';
function formatMoney(cents) {
  return \`$\${(cents / 100).toFixed(2)}\`;
}
function receiptLine(item) {
  return \`\${item.name}: \${formatMoney(item.cents)}\`;
}
function totalLine(items) {
  const cents = items.reduce((n, i) => n + i.cents, 0);
  return \`Total: \${formatMoney(cents)}\`;
}
module.exports = { formatMoney, receiptLine, totalLine };
` },
  check(dir, h) {
    const src = h.read(dir, 'orders.js');
    h.ok((src.match(/\.toFixed\(2\)/g) || []).length === 1, `.toFixed(2) appears ${(src.match(/\.toFixed\(2\)/g) || []).length} times, expected 1`);
    const m = h.load(dir, 'orders.js');
    h.ok(typeof m.formatMoney === 'function', 'formatMoney is not exported');
    h.ok(m.formatMoney(1250) === '$12.50' && m.formatMoney(5) === '$0.05', `formatMoney gives ${m.formatMoney(1250)} and ${m.formatMoney(5)}`);
    h.ok(m.receiptLine({ name: 'Tea', cents: 350 }) === 'Tea: $3.50', 'receiptLine changed');
    h.ok(m.totalLine([{ cents: 350 }, { cents: 1205 }]) === 'Total: $15.55', 'totalLine changed');
  },
});

// ---------- 11 ----------
task({
  id: '11-config-option', title: 'Add a config option with a default', agent: 'Back-end engineer',
  spec: `## Goal
Add a \`timeoutMs\` setting to \`settings.js\`.

## Files
- \`settings.js\`: change \`loadSettings\`.

## Steps
1. Add \`timeoutMs\` with a default of 5000 next to the other defaults.
2. An override replaces it, like the other settings.
3. If an override gives \`timeoutMs\` that is not a number greater than 0, throw an \`Error\` with the message \`timeoutMs must be a positive number\`.

## Acceptance checks
- \`loadSettings()\` returns \`{ port: 3000, host: 'localhost', timeoutMs: 5000 }\`.
- \`loadSettings({ timeoutMs: 100 }).timeoutMs\` is 100; \`loadSettings({ port: 8080 }).timeoutMs\` is 5000.
- \`timeoutMs: 0\`, \`-5\` and \`'fast'\` throw.`,
  fixture: {
    'settings.js': `'use strict';
const DEFAULTS = { port: 3000, host: 'localhost' };
function loadSettings(overrides = {}) {
  return { ...DEFAULTS, ...overrides };
}
module.exports = { loadSettings };
`,
  },
  solution: { 'settings.js': `'use strict';
const DEFAULTS = { port: 3000, host: 'localhost', timeoutMs: 5000 };
function loadSettings(overrides = {}) {
  const s = { ...DEFAULTS, ...overrides };
  if (typeof s.timeoutMs !== 'number' || !(s.timeoutMs > 0)) throw new Error('timeoutMs must be a positive number');
  return s;
}
module.exports = { loadSettings };
` },
  check(dir, h) {
    const { loadSettings } = h.load(dir, 'settings.js');
    h.deepEq(loadSettings(), { port: 3000, host: 'localhost', timeoutMs: 5000 }, 'loadSettings()');
    h.ok(loadSettings({ timeoutMs: 100 }).timeoutMs === 100, 'an override of timeoutMs is ignored');
    h.ok(loadSettings({ port: 8080 }).timeoutMs === 5000 && loadSettings({ port: 8080 }).port === 8080, 'other overrides break the default');
    for (const bad of [0, -5, 'fast']) h.throwsMsg(() => loadSettings({ timeoutMs: bad }), 'timeoutMs must be a positive number', `timeoutMs: ${JSON.stringify(bad)}`);
  },
});

// ---------- 12 ----------
task({
  id: '12-implement-from-spec', title: 'Implement a function from a specification', agent: 'Back-end engineer',
  spec: `## Goal
Implement \`slugify(text)\` in \`slug.js\`.

## Files
- \`slug.js\`: replace the placeholder with a working \`slugify\`.

## Steps
Apply these rules in this order:
1. Lowercase the text.
2. Trim spaces at both ends.
3. Replace every run of spaces and underscores with a single \`-\`.
4. Remove every character that is not a-z, 0-9 or \`-\`.
5. Collapse repeated \`-\` into one.
6. Remove \`-\` at the start and the end.

## Acceptance checks
- \`'Hello World'\` gives \`'hello-world'\`; \`'  Trim me  '\` gives \`'trim-me'\`; \`'snake_case_name'\` gives \`'snake-case-name'\`.
- \`'Café & Crème!'\` gives \`'caf-crme'\`; \`'--Already--slugged--'\` gives \`'already-slugged'\`; \`''\` gives \`''\`.`,
  fixture: {
    'slug.js': `'use strict';
// TODO: implement slugify as described in the task.
function slugify(text) {
  throw new Error('not implemented');
}
module.exports = { slugify };
`,
  },
  solution: { 'slug.js': `'use strict';
function slugify(text) {
  return String(text)
    .toLowerCase()
    .trim()
    .replace(/[\\s_]+/g, '-')
    .replace(/[^a-z0-9-]/g, '')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '');
}
module.exports = { slugify };
` },
  check(dir, h) {
    const { slugify } = h.load(dir, 'slug.js');
    for (const [input, want] of [
      ['Hello World', 'hello-world'], ['  Trim me  ', 'trim-me'], ['snake_case_name', 'snake-case-name'],
      ['Café & Crème!', 'caf-crme'], ['--Already--slugged--', 'already-slugged'], ['', ''], ['a  b', 'a-b'],
    ]) {
      let got; try { got = slugify(input); } catch (e) { got = `throws ${e.message}`; }
      h.ok(got === want, `slugify(${JSON.stringify(input)}) gave ${JSON.stringify(got)}, expected ${JSON.stringify(want)}`);
    }
  },
});

module.exports = tasks;
