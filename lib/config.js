// shipwise/config.json: the repo's settings, all optional.
//
//   {
//     "commit": false,                         commit to the task branch when the user approves the code
//     "tasks": { "keep": 3, "archive_size": 20 },   finished tasks kept in tasks.md; tasks per archive file
//     "skills": { "ignore": ["ship", "gstack:*"] }  skills /shipwise never uses: a name, pack:name or pack:*
//   }
import fs from 'node:fs';
import path from 'node:path';
import { DIR } from './runs.js';

/** @typedef {{ commit: boolean, tasks: { keep: number, archive_size: number }, skills: { ignore: string[] } }} Config */

/** @param {string} root @returns {Config} */
export function readConfig(root) {
  /** @type {any} */
  let c = {};
  try {
    c = JSON.parse(fs.readFileSync(path.join(root, DIR, 'config.json'), 'utf8')) ?? {};
  } catch {
    // missing or invalid: defaults
  }
  const int = (/** @type {unknown} */ v, /** @type {number} */ d) => (Number.isInteger(v) && /** @type {number} */ (v) >= 1 ? /** @type {number} */ (v) : d);
  const ignore = Array.isArray(c.skills?.ignore) ? c.skills.ignore.filter((/** @type {unknown} */ s) => typeof s === 'string') : [];
  return {
    commit: c.commit === true,
    tasks: { keep: int(c.tasks?.keep, 3), archive_size: int(c.tasks?.archive_size, 20) },
    skills: { ignore },
  };
}

/** The config file init writes: only the settings worth seeing. */
export const DEFAULT_CONFIG = `${JSON.stringify({ commit: false, tasks: { keep: 3, archive_size: 20 }, skills: { ignore: [] } }, null, 2)}\n`;
