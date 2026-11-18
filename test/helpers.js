import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

export const PKG = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const CLI = path.join(PKG, 'bin', 'shipwise.js');

/** A fresh git repo with one commit, as user "Test User". */
export function tempRepo() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'shipwise-test-'));
  const git = (/** @type {string[]} */ ...args) => spawnSync('git', args, { cwd: dir, encoding: 'utf8' });
  git('init', '-q', '-b', 'main');
  git('config', 'user.name', 'Test User');
  git('config', 'user.email', 'test@example.com');
  fs.writeFileSync(path.join(dir, 'README.md'), '# test\n');
  git('add', '-A');
  git('commit', '-q', '-m', 'init');
  return dir;
}

/** Run the CLI in dir, with extra environment. @param {string} dir @param {string[]} args @param {NodeJS.ProcessEnv} [extra] */
export function shipwise(dir, args, extra = {}) {
  /** @type {NodeJS.ProcessEnv} */
  const env = { ...process.env, SHIPWISE_SOURCE: 'github:example/shipwise#v0.0.0', ...extra };
  delete env.SHIPWISE_USER;
  // never see this machine's own skills: an empty Claude config folder unless the test brings a home
  if (extra.HOME && !extra.CLAUDE_CONFIG_DIR) delete env.CLAUDE_CONFIG_DIR;
  else if (!extra.CLAUDE_CONFIG_DIR) env.CLAUDE_CONFIG_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'shipwise-claude-'));
  return spawnSync(process.execPath, [CLI, ...args], { cwd: dir, encoding: 'utf8', env });
}

/** @param {string} file @param {unknown} value */
export function writeJson(file, value) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(value));
}
