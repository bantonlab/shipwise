// @ts-check
/**
 * Task paths, user folders and the write allowlist. Shared by the CLI and the dashboard.
 *
 * Every function that writes into a target repo resolves its target through
 * {@link resolveTask} or {@link insideTasks}, so writes can only land inside
 * `sgb-orchestrator/tasks/`.
 */
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

/** The package directory (engine/, dashboard/, templates/ …). */
export const PKG = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
/** The folder sgb-orchestrator owns inside a target repo. */
export const DIR = 'sgb-orchestrator';
/** Names inside a user folder that aren't tasks. */
export const RESERVED = new Set(['workflows', 'skills', 'archive']);
export const TASK_NAME = /^[a-z0-9][a-z0-9-]*$/;
/** User folder names, as produced by {@link userSlug}. */
export const USER_NAME = /^[a-z0-9._-]+$/;

/** An error with a message meant for the person (the CLI prints it after "sgb: "). */
export class SgbError extends Error {
  /** @param {string} message @param {number} [status] HTTP status for the dashboard */
  constructor(message, status = 400) {
    super(message);
    this.name = 'SgbError';
    this.status = status;
  }
}

/** Run git and return trimmed stdout, or '' on failure. @param {string[]} args @param {string} [cwd] */
export function git(args, cwd = process.cwd()) {
  try {
    return execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
  } catch {
    return '';
  }
}

/** @param {string} [cwd] */
export function repoRoot(cwd = process.cwd()) {
  const root = git(['rev-parse', '--show-toplevel'], cwd);
  if (!root) throw new SgbError('not inside a git repository');
  return root;
}

/**
 * The user folder name: SGB_USER, else git user.name, made folder-safe (lowercase, dashes);
 * "username" when neither gives anything usable.
 * @param {string} [cwd]
 */
export function userSlug(cwd = process.cwd()) {
  const raw = process.env.SGB_USER || git(['config', 'user.name'], cwd);
  const slug = raw.toLowerCase().replace(/[^a-z0-9._-]+/g, '-').replace(/^-+|-+$/g, '');
  return slug && slug !== '.' && slug !== '..' ? slug : 'username';
}

/** @param {string} root */
export function tasksRoot(root) {
  return path.join(root, DIR, 'tasks');
}

/** @param {string} root */
export function isInstalled(root) {
  return fs.existsSync(path.join(root, DIR, 'config.json'));
}

/**
 * Resolve a task name or path (as typed on the CLI) to its folder, relative to the repo root.
 * @param {string} root @param {string} name @param {string} [user] defaults to {@link userSlug}
 */
export function taskDir(root, name, user) {
  if (!name) throw new SgbError('give a task name');
  if (name.includes('/')) {
    const abs = path.resolve(name);
    if (!fs.existsSync(abs)) throw new SgbError(`no task folder at ${name}`);
    return path.relative(root, abs);
  }
  if (!TASK_NAME.test(name)) throw new SgbError('task names use lowercase letters, digits and dashes');
  if (RESERVED.has(name)) throw new SgbError(`"${name}" is reserved inside user folders`);
  return path.join(DIR, 'tasks', user ?? userSlug(root), name);
}

/**
 * The relative folder for a (user, task) pair from an untrusted source such as a URL.
 * @param {string} user @param {string} task
 */
export function taskRelFor(user, task) {
  if (!USER_NAME.test(user) || user === '.' || user === '..') throw new SgbError('invalid user name', 404);
  if (!TASK_NAME.test(task) || RESERVED.has(task)) throw new SgbError('invalid task name', 404);
  return path.join(DIR, 'tasks', user, task);
}

/** @param {string} parent @param {string} child */
function within(parent, child) {
  const r = path.relative(parent, child);
  return r !== '' && !r.startsWith('..') && !path.isAbsolute(r);
}

/** Realpath of the longest existing prefix of abs, with the rest appended. @param {string} abs */
function realish(abs) {
  let head = abs;
  const tail = [];
  while (!fs.existsSync(head)) {
    const up = path.dirname(head);
    if (up === head) break;
    tail.unshift(path.basename(head));
    head = up;
  }
  return path.join(fs.realpathSync(head), ...tail);
}

/**
 * Check that a path lies inside sgb-orchestrator/<sub>/ of this repo, following symlinks,
 * and return it as an absolute path. Throws otherwise. The only folders sgb writes to are
 * tasks/ and workflows/.
 * @param {string} root @param {'tasks' | 'workflows'} sub @param {string} p absolute, or relative to root
 */
export function insideDir(root, sub, p) {
  const abs = path.resolve(root, p);
  const base = path.join(root, DIR, sub);
  if (!within(base, abs)) throw new SgbError(`refusing to write outside ${DIR}/${sub}/: ${path.relative(root, abs)}`, 403);
  // following every symlink (including the folder itself), the target must still be in this repo's folder
  const realBase = path.join(fs.realpathSync(root), DIR, sub);
  if (!within(realBase, realish(abs))) {
    throw new SgbError(`refusing to write outside ${DIR}/${sub}/ (symlink): ${path.relative(root, abs)}`, 403);
  }
  return abs;
}

/** {@link insideDir} for sgb-orchestrator/tasks/. @param {string} root @param {string} p */
export function insideTasks(root, p) {
  return insideDir(root, 'tasks', p);
}

/**
 * @typedef {{ root: string, rel: string, abs: string, name: string }} Task
 *   rel is relative to the repo root; name is how messages refer to the task.
 */

/**
 * Resolve a task folder for writing. The folder must lie inside sgb-orchestrator/tasks/.
 * @param {string} root @param {string} rel @param {string} [name] for messages; defaults to the folder name
 * @returns {Task}
 */
export function resolveTask(root, rel, name) {
  const abs = insideTasks(root, rel);
  return { root, rel, abs, name: name ?? path.basename(rel) };
}

/**
 * A file inside a task folder, checked against the allowlist (symlinks included).
 * @param {Task} task @param {string} file relative to the task folder
 */
export function taskFile(task, file) {
  return insideTasks(task.root, path.join(task.abs, file));
}

/**
 * Every task folder (a directory with spec.md) for one user, or for all users.
 * @param {string} root @param {{ user?: string, all?: boolean }} [opts]
 * @returns {{ user: string, task: string, rel: string, abs: string }[]}
 */
export function listTaskDirs(root, opts = {}) {
  const base = tasksRoot(root);
  if (!fs.existsSync(base)) return [];
  const users = opts.all
    ? fs.readdirSync(base).filter((u) => fs.statSync(path.join(base, u)).isDirectory()).sort()
    : [opts.user ?? userSlug(root)];
  const out = [];
  for (const u of users) {
    const ud = path.join(base, u);
    if (!fs.existsSync(ud)) continue;
    for (const t of fs.readdirSync(ud).sort()) {
      const td = path.join(ud, t);
      if (RESERVED.has(t) || !fs.statSync(td).isDirectory() || !fs.existsSync(path.join(td, 'spec.md'))) continue;
      out.push({ user: u, task: t, rel: path.join(DIR, 'tasks', u, t), abs: td });
    }
  }
  return out;
}
