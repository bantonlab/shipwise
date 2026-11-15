#!/usr/bin/env node
// @ts-check
/**
 * Fails if dashboard/dist is stale: rebuilds the UI into a temporary folder and compares it,
 * file by file, with the committed dashboard/dist. Fix with: npm run build:ui
 */
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DIST = path.join(ROOT, 'dashboard', 'dist');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'sgb-dist-'));

const vite = path.join(ROOT, 'node_modules', 'vite', 'bin', 'vite.js');
if (!fs.existsSync(vite)) {
  console.error('check:ui needs the dev dependencies: npm install');
  process.exit(2);
}
const r = spawnSync(process.execPath, [vite, 'build', '--config', path.join(ROOT, 'dashboard', 'ui', 'vite.config.js'), '--outDir', tmp, '--emptyOutDir', '--logLevel', 'error'], { stdio: 'inherit', cwd: ROOT });
if (r.status !== 0) process.exit(r.status ?? 1);

/** @param {string} dir @returns {Map<string, Buffer>} */
function tree(dir) {
  const out = new Map();
  /** @param {string} d */
  const walk = (d) => {
    if (!fs.existsSync(d)) return;
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      const p = path.join(d, e.name);
      if (e.isDirectory()) walk(p);
      else out.set(path.relative(dir, p), fs.readFileSync(p));
    }
  };
  walk(dir);
  return out;
}

const want = tree(tmp);
const have = tree(DIST);
const problems = [];
for (const [f, buf] of want) {
  if (!have.has(f)) problems.push(`missing  dashboard/dist/${f}`);
  else if (!buf.equals(/** @type {Buffer} */ (have.get(f)))) problems.push(`differs  dashboard/dist/${f}`);
}
for (const f of have.keys()) if (!want.has(f)) problems.push(`extra    dashboard/dist/${f}`);
fs.rmSync(tmp, { recursive: true, force: true });

if (problems.length) {
  console.error(`dashboard/dist is stale:\n  ${problems.join('\n  ')}\nRebuild it with: npm run build:ui, and commit dashboard/dist.`);
  process.exit(1);
}
console.log(`dashboard/dist is up to date (${want.size} files).`);
