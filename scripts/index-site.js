#!/usr/bin/env node
'use strict';
// One command to make the agent fully aware of a bank website:
//   npm run index:site -- https://www.your-bank.com [--max-pages 300]
// Crawls the site (Playwright), then writes site-context/<domain>/ ask-context.json,
// ask-exact-context.json and site-index.json. Without these the agent still works on
// that site in live-page mode (current page only).
const { spawnSync } = require('node:child_process');
const path = require('node:path');

const [url, ...rest] = process.argv.slice(2);
if (!url || !/^https?:\/\//i.test(url)) {
  console.error('Usage: npm run index:site -- https://www.your-bank.com [--max-pages 300] [--max-depth 5]');
  process.exit(1);
}
const domain = new URL(url).hostname.replace(/^www\./, '');
const outDir = path.join('site-context', domain);
const context = path.join(outDir, 'context.json');
const flag = (name, fallback) => {
  const i = rest.indexOf(name);
  return i !== -1 && rest[i + 1] ? rest[i + 1] : fallback;
};

const steps = [
  ['Crawling', 'build-site-context.js', ['--url', url, '--out', context,
    '--max-pages', flag('--max-pages', '300'), '--max-depth', flag('--max-depth', '5'), '--ollama', 'off']],
  // Real bank sites always have a few dead links; publish what was captured.
  ['Building ASK context', 'build-ask-context.js', [context, outDir, '--allow-partial']],
  ['Building ACT navigation index', 'build-site-index.js', [url, '--context', context, '--allow-partial']],
];
for (const [label, script, args] of steps) {
  console.log(`\n▶ ${label}…`);
  const r = spawnSync(process.execPath, [path.join(__dirname, script), ...args], { stdio: 'inherit' });
  if (r.status !== 0) process.exit(r.status || 1);
}
console.log(`\n✔ ${domain} indexed → ${outDir}. Restart is not needed; the backend picks it up within 5 minutes.`);
