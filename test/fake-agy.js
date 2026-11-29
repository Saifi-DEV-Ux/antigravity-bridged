'use strict';
// Stand-in for the Antigravity CLI used by the test suite.
// Behaves like `agy -p <prompt> --output-format json`: edits a file, writes the
// report the prompt asks for, prints one JSON result line.
const fs = require('fs');
const path = require('path');

const args = process.argv.slice(2);
if (args[0] === 'models') { console.log('fake-model\tFake Model'); process.exit(0); }

const prompt = args[args.indexOf('-p') + 1] || '';
const conv = args.includes('--conversation') ? args[args.indexOf('--conversation') + 1] : 'fake-conv-1';
const report = (prompt.match(/\.bridge\/reports\/[\w.-]+\.md/) || [])[0];
const isFollowup = /follow-up/i.test(prompt);

if (process.env.FAKE_AGY_FAIL) { console.error('simulated failure'); process.exit(3); }
const delay = Number(process.env.FAKE_AGY_DELAY_MS || 0);

setTimeout(() => {
  fs.appendFileSync('app.txt', isFollowup ? 'fixed\n' : 'hello\n');
  if (report) {
    fs.mkdirSync(path.dirname(report), { recursive: true });
    if (isFollowup) fs.appendFileSync(report, '\n## Follow-up 2\nFixed it.\n');
    else fs.writeFileSync(report, '## Summary\nCreated app.txt\n');
  }
  console.log(JSON.stringify({
    conversation_id: conv, status: 'SUCCESS',
    response: isFollowup ? 'Applied follow-up.' : 'Implemented task.',
    duration_seconds: 0.1, num_turns: 1, usage: { total_tokens: 1 },
  }));
}, delay);
