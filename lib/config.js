/**
 * The repo's shipwise settings, in .shipwise/config.json. All optional; init writes the
 * defaults so they're easy to find:
 *
 *   { "tasks": { "dir": "tasks", "commit": true, "keep": 3, "archiveSize": 20 }, "retro": true }
 *
 * - dir: the task folder (shp-tasks when the repo had a tasks/ of its own)
 * - commit: commit each task's result with the task file; false keeps tasks out of git
 * - keep: finished tasks kept in tasks.md before the older ones are archived
 * - archiveSize: tasks per archive file
 *
 * "tasks": false turns tasks off: runs take only the task they're given, and record nothing.
 * "retro": false turns off the retro, which ends each run by proposing edits to the repo's
 * skills, tests and CLAUDE.md from the reviews and the person's feedback.
 */
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { errorMessage } from './errors.js';

export const CONFIG_FILE = '.shipwise/config.json';

/**
 * The task settings.
 *
 * @typedef {object} TaskSettings
 * @property {boolean} enabled - Whether runs are kept as tasks in the task folder.
 * @property {string} dir - The task folder, relative to the repo root.
 * @property {boolean} commit - Whether a run's result is committed with the task file.
 * @property {number} keep - Finished tasks kept in tasks.md.
 * @property {number} archiveSize - Tasks per archive file.
 */

/**
 * The settings, with defaults filled in.
 *
 * @typedef {object} Config
 * @property {TaskSettings} tasks - The task settings.
 * @property {boolean} retro - Whether each run ends with a retro on the repo's skills.
 * @property {string[]} models - The models workflow nodes can name, as the agent the repo uses
 *   calls them. Set by the agent at setup; empty means any.
 */

/** A model's name: letters, digits and . _ : / - (`opus`, `gemini-3-pro`, `openai/gpt-5`). */
export const MODEL = /^[\w.:/-]{1,80}$/;

/** The defaults, as init writes them. */
export const DEFAULT_TASKS = { dir: 'tasks', commit: true, keep: 3, archiveSize: 20 };

/**
 * A whole number of at least 1, or the fallback.
 *
 * @param {unknown} value - The value from the file.
 * @param {number} fallback - The default.
 * @returns {number} The number.
 */
function positiveInt(value, fallback) {
  return typeof value === 'number' && Number.isInteger(value) && value >= 1 ? value : fallback;
}

/**
 * A folder name inside the repo: no absolute paths, no "..".
 *
 * @param {unknown} value - The value from the file.
 * @returns {string} The folder, or the default.
 */
function safeDir(value) {
  if (typeof value !== 'string') return DEFAULT_TASKS.dir;
  const clean = path.posix.normalize(value.replace(/\\/g, '/')).replace(/^\.\/|\/+$/g, '');
  const bad = !clean || clean === '.' || path.posix.isAbsolute(clean) || clean.split('/').includes('..');

  return bad ? DEFAULT_TASKS.dir : clean;
}

/**
 * The raw settings file.
 *
 * A file that isn't valid JSON is an error, not a missing file: falling back to defaults
 * would quietly put tasks in the wrong folder, and init would overwrite the person's settings.
 *
 * @param {string} root - The repo root.
 * @returns {any} Its parsed content, or null when there's no file.
 * @throws {Error} When the file isn't valid JSON.
 */
export function readRawConfig(root) {
  let text;
  try {
    text = fs.readFileSync(path.join(root, CONFIG_FILE), 'utf8');
  } catch {
    return null;
  }

  try {
    return JSON.parse(text);
  } catch (err) {
    throw new Error(`${CONFIG_FILE} isn't valid JSON (${errorMessage(err)}). Fix it, or delete it `
      + 'to start again from the defaults.');
  }
}

/**
 * The repo's settings, with defaults for anything missing or invalid.
 *
 * @param {string} root - The repo root.
 * @returns {Config} The settings.
 */
export function readConfig(root) {
  const raw = readRawConfig(root) ?? {};
  const tasks = raw.tasks && typeof raw.tasks === 'object' ? raw.tasks : {};

  return {
    tasks: {
      enabled: raw.tasks !== false,
      dir: safeDir(tasks.dir),
      // on unless turned off: committed tasks and results are the repo's memory
      commit: tasks.commit !== false,
      keep: positiveInt(tasks.keep, DEFAULT_TASKS.keep),
      archiveSize: positiveInt(tasks.archiveSize, DEFAULT_TASKS.archiveSize),
    },
    // on unless turned off: the retro is how the repo's skills get better
    retro: raw.retro !== false,
    models: Array.isArray(raw.models)
      ? [...new Set(raw.models.filter((/** @type {unknown} */ m) => typeof m === 'string' && MODEL.test(m)))]
      : [],
  };
}

/**
 * The person's task folder name: SHIPWISE_USER, else git's user.name, made safe for a folder.
 *
 * @param {string} root - The repo root.
 * @returns {string} The name, or "username" when there's nothing usable.
 */
export function userSlug(root) {
  const fromGit = spawnSync('git', ['config', 'user.name'], { cwd: root, encoding: 'utf8' });
  const raw = process.env.SHIPWISE_USER || (fromGit.status === 0 ? fromGit.stdout.trim() : '');
  const slug = raw.toLowerCase().replace(/[^a-z0-9._-]+/g, '-').replace(/^[-.]+|[-.]+$/g, '');

  return slug || 'username';
}
