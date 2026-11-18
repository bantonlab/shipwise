/**
 * shipwise/config.json: the repo's settings, all optional.
 *
 *   {
 *     "commit": false,                              commit to the task branch when the user
 *                                                   approves the code
 *     "retro": true,                                gather lessons through each run and
 *                                                   propose skill, test and rubric edits at
 *                                                   the close; false only records the task
 *     "tasks": { "keep": 3, "archive_size": 20 },   finished tasks kept in tasks.md; tasks per
 *                                                   archive file
 *     "skills": { "ignore": ["ship", "gstack:*"] }  skills /shipwise never uses: a name,
 *                                                   pack:name or pack:*
 *   }
 */
import fs from 'node:fs';
import path from 'node:path';
import { DIR } from './runs.js';

/**
 * How the task list is kept tidy.
 *
 * @typedef {object} TaskSettings
 * @property {number} keep - How many of the newest finished tasks stay in tasks.md.
 * @property {number} archive_size - How many tasks an archive file holds before a new one starts.
 */

/**
 * Which skills /shipwise leaves alone.
 *
 * @typedef {object} SkillSettings
 * @property {string[]} ignore - Skills never used: a name, pack:name or pack:*.
 */

/**
 * The repo's settings, with defaults filled in.
 *
 * @typedef {object} Config
 * @property {boolean} commit - Whether to commit to the task branch when the user approves.
 * @property {boolean} retro - Whether each task closes with a retro that proposes lessons.
 * @property {TaskSettings} tasks - How the task list is kept tidy.
 * @property {SkillSettings} skills - Which skills /shipwise leaves alone.
 */

/**
 * A setting that must be a whole number of at least 1.
 *
 * @param {unknown} value - The value from config.json, if any.
 * @param {number} fallback - The default when the value is missing or not usable.
 * @returns {number} The value, or the fallback.
 */
function positiveInt(value, fallback) {
  if (typeof value === 'number' && Number.isInteger(value) && value >= 1) return value;
  return fallback;
}

/**
 * The repo's settings from shipwise/config.json, with defaults for anything missing or invalid.
 *
 * @param {string} root - The repo root.
 * @returns {Config} The settings.
 */
export function readConfig(root) {
  /** @type {any} */
  let raw = {};
  try {
    raw = JSON.parse(fs.readFileSync(path.join(root, DIR, 'config.json'), 'utf8')) ?? {};
  } catch {
    // missing or invalid: defaults
  }

  const ignore = Array.isArray(raw.skills?.ignore)
    ? raw.skills.ignore.filter((/** @type {unknown} */ skill) => typeof skill === 'string')
    : [];

  return {
    commit: raw.commit === true,
    // on unless turned off explicitly: the retro is how the repo's skills get better
    retro: raw.retro !== false,
    tasks: {
      keep: positiveInt(raw.tasks?.keep, 3),
      archive_size: positiveInt(raw.tasks?.archive_size, 20),
    },
    skills: { ignore },
  };
}

/** The config file init writes: only the settings worth seeing. */
export const DEFAULT_CONFIG = `${JSON.stringify(
  { commit: false, retro: true, tasks: { keep: 3, archive_size: 20 }, skills: { ignore: [] } },
  null,
  2,
)}\n`;
