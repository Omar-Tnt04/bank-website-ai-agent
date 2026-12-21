#!/usr/bin/env node
'use strict';
// Runs every offline test (no models, no backend needed).
// `npm test -- --e2e` also runs the headless Chromium extension test (needs port 5000 free).
const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');

const root = path.join(__dirname, '..');
const list = (dir, re) => fs.readdirSync(path.join(root, dir)).filter((f) => re.test(f)).map((f) => path.join(dir, f));
const tests = [
  ...list('backend-node/tests', /\.test\.js$/),
  ...list('scripts/tests', /\.test\.(js|cjs)$/).filter((f) => !f.includes('extension-flow')),
  ...list('widget-agent/tests', /\.test\.mjs$/),
  ...(process.argv.includes('--e2e') ? ['scripts/tests/extension-flow.test.cjs'] : []),
];
let failed = 0;
for (const test of tests) {
  const r = spawnSync(process.execPath, [test], { cwd: root, encoding: 'utf8', env: { ...process.env, REQUEST_LOG_MODE: 'off' } });
  const ok = r.status === 0;
  if (!ok) failed++;
  console.log(`${ok ? '✔' : '✘'} ${test}`);
  if (!ok) console.log((r.stdout + r.stderr).split('\n').slice(-15).join('\n'));
}
console.log(`\n${tests.length - failed}/${tests.length} test files passed`);
process.exit(failed ? 1 : 0);
