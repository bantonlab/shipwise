/**
 * Working on the page with hot reload: `npm run dev [-- <repo>]`, or `make dev REPO=<repo>`.
 *
 * Starts the real shipwise server on a repo (this one by default), signs in to it, and runs
 * Vite's dev server in front of it. Vite serves ui/src/ with hot reload and passes /api/ on
 * to shipwise with the session cookie and shipwise's own Origin, so the server's checks stay
 * as they are. Both listen on 127.0.0.1 only. Saving a workflow on the page writes it into
 * that repo, as the real page does.
 */
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createServer } from 'vite';
import { claudeConfigDir, projectSlug } from '../lib/runs.js';
import { startUi } from '../lib/ui.js';

const PKG = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const API_PORT = Number(process.env.API_PORT ?? 4318);
const PORT = Number(process.env.PORT ?? 5173);

/**
 * The repo to work on: the argument, else REPO, else this checkout; its git root if it has one.
 *
 * @returns {string} The repo root.
 */
function repoRoot() {
  const given = path.resolve(process.argv[2] ?? process.env.REPO ?? PKG);
  if (!fs.existsSync(given)) throw new Error(`no such folder: ${given}`);
  const git = spawnSync('git', ['rev-parse', '--show-toplevel'], { cwd: given, encoding: 'utf8' });
  return git.status === 0 ? git.stdout.trim() : given;
}

/**
 * Signs in to the shipwise server the way a browser does with the printed link.
 *
 * @param {string} url - The printed link, with its token.
 * @returns {Promise<string>} The session cookie, as `name=value`.
 */
function signIn(url) {
  return new Promise((resolve, reject) => {
    http.get(url, (res) => {
      res.resume();
      const cookie = String(res.headers['set-cookie']?.[0] ?? '').split(';')[0];
      if (cookie) resolve(cookie);
      else reject(new Error(`signing in failed: ${res.statusCode}`));
    }).on('error', reject);
  });
}

const root = repoRoot();
const api = await startUi({
  root,
  port: API_PORT,
  projectDir: path.join(claudeConfigDir(), 'projects', projectSlug(root)),
  version: 'dev',
});
const target = `http://127.0.0.1:${api.port}`;
const cookie = await signIn(api.url);

const vite = await createServer({
  configFile: path.join(PKG, 'ui', 'vite.config.js'),
  server: {
    host: '127.0.0.1',
    port: PORT,
    strictPort: true,
    proxy: {
      '/api': { target, changeOrigin: true, headers: { cookie, origin: target } },
    },
  },
});
await vite.listen();

console.log(`shipwise dev on ${path.basename(root)} (${root})
  page:  http://127.0.0.1:${PORT}/   (hot reload from ui/src/)
  api:   ${target}
Ctrl+C stops both.`);

for (const signal of /** @type {const} */ (['SIGINT', 'SIGTERM'])) {
  process.on(signal, async () => {
    await vite.close();
    await api.close();
    process.exit(0);
  });
}
