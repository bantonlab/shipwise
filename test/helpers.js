/**
 * Shared test helpers: throwaway git repos, running the shipwise CLI the way a user would, and
 * writing JSON fixtures.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

export const PKG = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const CLI = path.join(PKG, 'bin', 'shipwise.js');

/**
 * A fresh git repo in a temp folder, with one commit, as user "Test User".
 *
 * @returns {string} The repo's folder.
 */
export function tempRepo() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'shipwise-test-'));

  /**
   * Runs git in the new repo.
   *
   * @param {...string} args - The git arguments.
   */
  function git(...args) {
    spawnSync('git', args, { cwd: dir, encoding: 'utf8' });
  }

  git('init', '-q', '-b', 'main');
  git('config', 'user.name', 'Test User');
  git('config', 'user.email', 'test@example.com');
  fs.writeFileSync(path.join(dir, 'README.md'), '# test\n');
  git('add', '-A');
  git('commit', '-q', '-m', 'init');

  return dir;
}

/**
 * Runs the shipwise CLI in a folder, isolated from this machine's own setup.
 *
 * @param {string} dir - The folder to run it in.
 * @param {string[]} args - The CLI arguments.
 * @param {NodeJS.ProcessEnv} [extra] - Environment to add, such as a fake HOME.
 * @returns {import('node:child_process').SpawnSyncReturns<string>} The finished process.
 */
export function shipwise(dir, args, extra = {}) {
  /** @type {NodeJS.ProcessEnv} */
  const env = { ...process.env, SHIPWISE_SOURCE: 'github:example/shipwise#v0.0.0', ...extra };
  // so the task folder comes from the repo's git user, as in tempRepo
  delete env.SHIPWISE_USER;

  // Never see this machine's own skills. A test that brings its own HOME gets that home's
  // ~/.claude; any other test gets an empty Claude config folder.
  if (extra.HOME && !extra.CLAUDE_CONFIG_DIR) {
    delete env.CLAUDE_CONFIG_DIR;
  } else if (!extra.CLAUDE_CONFIG_DIR) {
    env.CLAUDE_CONFIG_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'shipwise-claude-'));
  }

  return spawnSync(process.execPath, [CLI, ...args], { cwd: dir, encoding: 'utf8', env });
}

/**
 * Writes a value as JSON, creating the file's folder first.
 *
 * @param {string} file - The file to write.
 * @param {unknown} value - The value to store.
 */
export function writeJson(file, value) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(value));
}
