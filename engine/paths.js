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
/** Workflow names (and other names that become file names). */
export const NAME = /^[a-z0-9][a-z0-9-]*$/;
/** A task's run folder name: runs/task-<N>/. */
export const RUN_NAME = /^task-([1-9]\d*)$/;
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
 * A task number from what people type: "3", "task-3", "Task 3" or "#3".
 * @param {string} ref @returns {number}
 */
export function taskNumber(ref) {
  const m = String(ref ?? '').trim().match(/^(?:task[- ]?|#)?([1-9]\d*)$/i);
  if (/^(?:task[- ]?|#)?0$/i.test(String(ref ?? '').trim())) throw new SgbError('Task 0 is the sample in tasks.md and never runs. Add your own task above it (or under "## Next").');
  if (!m) throw new SgbError(`give a task number, e.g. 3 for "## Task 3" in tasks.md (got "${ref}")`);
  return Number(m[1]);
}

/** A task's run folder, relative to the repo root. @param {string} user @param {number} n */
export function runRel(user, n) {
  return path.join(DIR, 'tasks', user, 'runs', `task-${n}`);
}

/**
 * Resolve a task (a number as typed on the CLI, or a run folder path) to its run folder,
 * relative to the repo root.
 * @param {string} root @param {string} ref @param {string} [user] defaults to {@link userSlug}
 */
export function taskDir(root, ref, user) {
  if (!ref) throw new SgbError('give a task number');
  if (String(ref).includes('/')) {
    const rel = path.relative(root, path.resolve(ref));
    parseRunRel(rel);
    return rel;
  }
  return runRel(user ?? userSlug(root), taskNumber(ref));
}

/**
 * The run folder for a (user, task) pair from an untrusted source such as a URL.
 * @param {string} user @param {string} task "task-<N>"
 */
export function taskRelFor(user, task) {
  if (!USER_NAME.test(user) || user === '.' || user === '..') throw new SgbError('invalid user name', 404);
  const m = task.match(RUN_NAME);
  if (!m) throw new SgbError('invalid task', 404);
  return runRel(user, Number(m[1]));
}

/** User and task number of a run folder path. @param {string} rel relative to the repo root */
function parseRunRel(rel) {
  const parts = path.normalize(rel).split(path.sep);
  const m = parts.length === 5 && parts[0] === DIR && parts[1] === 'tasks' && parts[3] === 'runs' ? parts[4].match(RUN_NAME) : null;
  if (!m || !USER_NAME.test(parts[2]) || parts[2] === '.' || parts[2] === '..') {
    throw new SgbError(`not a task run folder (${DIR}/tasks/<user>/runs/task-<N>): ${rel}`);
  }
  return { user: parts[2], number: Number(m[1]) };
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
 * @typedef {{ root: string, rel: string, abs: string, name: string, user: string, number: number }} Task
 *   rel and abs are the task's run folder (rel relative to the repo root); name is "task-<N>".
 */

/**
 * Resolve a task's run folder for writing. The folder must lie inside sgb-orchestrator/tasks/.
 * @param {string} root @param {string} rel the run folder, relative to the repo root
 * @returns {Task}
 */
export function resolveTask(root, rel) {
  const { user, number } = parseRunRel(rel);
  const abs = insideTasks(root, rel);
  return { root, rel, abs, name: `task-${number}`, user, number };
}

/**
 * A file inside a task's run folder, checked against the allowlist (symlinks included).
 * @param {Task} task @param {string} file relative to the run folder
 */
export function taskFile(task, file) {
  return insideTasks(task.root, path.join(task.abs, file));
}

/** User folders: one, or every one. @param {string} root @param {{ user?: string, all?: boolean }} [opts] */
export function listUsers(root, opts = {}) {
  const base = tasksRoot(root);
  if (!opts.all) return [opts.user ?? userSlug(root)];
  if (!fs.existsSync(base)) return [];
  return fs.readdirSync(base).filter((u) => USER_NAME.test(u) && fs.statSync(path.join(base, u)).isDirectory()).sort();
}

/**
 * Every task run folder (runs/task-<N>/) for one user, or for all users.
 * @param {string} root @param {{ user?: string, all?: boolean }} [opts]
 * @returns {{ user: string, task: string, number: number, rel: string, abs: string }[]}
 */
export function listTaskDirs(root, opts = {}) {
  const out = [];
  for (const u of listUsers(root, opts)) {
    const rd = path.join(tasksRoot(root), u, 'runs');
    if (!fs.existsSync(rd)) continue;
    for (const t of fs.readdirSync(rd)) {
      const m = t.match(RUN_NAME);
      if (!m || !fs.statSync(path.join(rd, t)).isDirectory()) continue;
      out.push({ user: u, task: t, number: Number(m[1]), rel: runRel(u, Number(m[1])), abs: path.join(rd, t) });
    }
  }
  return out.sort((a, b) => a.user.localeCompare(b.user) || b.number - a.number);
}
