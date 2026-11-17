// @ts-check
/** Shared test fixtures: throwaway target repos, the CLI, and a signed-in dashboard client. */
import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const PKG = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const FAKE_BIN = path.join(PKG, 'test', 'fixtures', 'bin');
export const USER = 'test-user';

/** @param {string} cwd @param {string[]} args */
export function git(cwd, args) {
  return execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
}

/**
 * A git repo with sgb-orchestrator scaffolded the way `sgb init` does (without the setup
 * agent), on a feature branch, with a test command that passes.
 * @param {{ testCommand?: string, base?: string, bare?: boolean }} [opts]
 *   base: parent folder (Docker Desktop can only mount shared folders such as your home);
 *   bare: an initial commit on a feature branch, without sgb scaffolded
 */
export function makeRepo(opts = {}) {
  const base = opts.base ?? os.tmpdir();
  fs.mkdirSync(base, { recursive: true });
  const root = fs.realpathSync(fs.mkdtempSync(path.join(base, 'sgb-test-')));
  git(root, ['init', '-q', '-b', 'main']);
  git(root, ['config', 'user.name', 'Test User']);
  git(root, ['config', 'user.email', 'test@example.invalid']);
  git(root, ['config', 'commit.gpgsign', 'false']);
  if (opts.bare) {
    fs.writeFileSync(path.join(root, 'CLAUDE.md'), '# Project\n\n## Suggestions\n');
    git(root, ['add', '-A']);
    git(root, ['commit', '-q', '-m', 'init']);
    git(root, ['checkout', '-q', '-b', 'feature']);
    return root;
  }
  const cfg = JSON.parse(fs.readFileSync(path.join(PKG, 'templates', 'config.json'), 'utf8'));
  cfg.test_command = opts.testCommand ?? 'true';
  fs.mkdirSync(path.join(root, 'sgb-orchestrator', 'tasks', USER), { recursive: true });
  fs.writeFileSync(path.join(root, 'sgb-orchestrator', 'config.json'), `${JSON.stringify(cfg, null, 2)}\n`);
  fs.writeFileSync(path.join(root, 'sgb-orchestrator', 'tasks', USER, '.gitkeep'), '');
  fs.writeFileSync(path.join(root, '.gitignore'), '# sgb-orchestrator\nsgb-orchestrator/local/\nsgb-orchestrator/tasks/*/runs/*/raw/\n');
  fs.writeFileSync(path.join(root, 'CLAUDE.md'), '# Project\n\n## Suggestions\n');
  git(root, ['add', '-A']);
  git(root, ['commit', '-q', '-m', 'init']);
  git(root, ['checkout', '-q', '-b', 'feature']);
  return root;
}

/** Environment for child processes: the fake claude first on PATH, no SGB_USER override. @param {Record<string, string>} [extra] */
export function testEnv(extra = {}) {
  /** @type {Record<string, string | undefined>} */
  const env = { ...process.env, PATH: `${FAKE_BIN}${path.delimiter}${process.env.PATH}`, ...extra };
  delete env.SGB_USER;
  delete env.SGB_HOME;
  // a subscription unless a test says otherwise (these decide whether a cost is shown)
  for (const k of ['ANTHROPIC_API_KEY', 'ANTHROPIC_AUTH_TOKEN', 'CLAUDE_CODE_USE_BEDROCK', 'CLAUDE_CODE_USE_VERTEX']) if (!(k in extra)) delete env[k];
  return /** @type {NodeJS.ProcessEnv} */ (env);
}

/**
 * Run the CLI in a repo. @param {string} root @param {string[]} args @param {string} [cli]
 */
export function sgb(root, args, cli = path.join(PKG, 'engine', 'sgb.js')) {
  const r = spawnSync(process.execPath, [cli, ...args], { cwd: root, encoding: 'utf8', env: testEnv() });
  return { status: r.status, stdout: r.stdout, stderr: r.stderr };
}

/** Every file under dir (relative path → content), skipping .git and raw/. @param {string} dir */
export function snapshot(dir) {
  /** @type {Record<string, string>} */
  const out = {};
  /** @param {string} d */
  const walk = (d) => {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      if (e.name === '.git' || e.name === 'raw') continue;
      const p = path.join(d, e.name);
      if (e.isDirectory()) walk(p);
      else out[path.relative(dir, p)] = fs.readFileSync(p, 'utf8');
    }
  };
  walk(dir);
  return out;
}

/** A task's run folder. @param {string} root @param {number} n */
export function taskPath(root, n, user = USER) {
  return path.join(root, 'sgb-orchestrator', 'tasks', user, 'runs', `task-${n}`);
}

/** The user's tasks.md. @param {string} root */
export function tasksMd(root, user = USER) {
  return path.join(root, 'sgb-orchestrator', 'tasks', user, 'tasks.md');
}

/**
 * A signed-in client for a running dashboard.
 * @param {{ url: string, origin: string }} d
 */
export async function signIn(d) {
  const r = await fetch(d.url, { redirect: 'manual' });
  if (r.status !== 302) throw new Error(`sign-in failed: ${r.status}`);
  const cookie = /** @type {string} */ (r.headers.get('set-cookie')).split(';')[0];
  /** @param {string} p @param {any} [body] @returns {Promise<{ status: number, data: any }>} */
  const call = async (p, body) => {
    const res = await fetch(`${d.origin}${p}`, body === undefined
      ? { headers: { cookie } }
      : { method: 'POST', headers: { cookie, origin: d.origin, 'content-type': 'application/json' }, body: JSON.stringify(body) });
    const data = await res.json();
    return { status: res.status, data };
  };
  return { cookie, get: (/** @type {string} */ p) => call(p), post: (/** @type {string} */ p, /** @type {any} */ b = {}) => call(p, b) };
}

/** Poll until fn() is truthy. @param {() => Promise<any>} fn @param {number} [ms] @returns {Promise<any>} */
export async function until(fn, ms = 60000) {
  const end = Date.now() + ms;
  for (;;) {
    const v = await fn();
    if (v) return v;
    if (Date.now() > end) throw new Error('timed out');
    await new Promise((r) => setTimeout(r, 100));
  }
}
