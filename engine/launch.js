// @ts-check
/**
 * How to start the engine for a task. `sgb run` spawns exactly this.
 */
import fs from 'node:fs';
import path from 'node:path';
import { PKG, SgbError } from './paths.js';
import { findTask } from './tasks.js';

/** Engine exit codes (see factory.sh). */
export const EXIT = { DONE: 0, ERROR: 1, WAITING: 10 };

/**
 * The command, arguments and options for one engine run.
 * @param {import('./paths.js').Task} task @param {{ wait?: boolean }} [opts] wait: false exits 10 at the first wait
 */
export function engineCommand(task, opts = {}) {
  if (!findTask(task.root, task.user, task.number) && !fs.existsSync(path.join(task.abs, 'state.json'))) {
    throw new SgbError(`there's no "## Task ${task.number}" in your tasks.md or its archive. Add it at the top of tasks.md, or run sgb new "<title>"`, 404);
  }
  return {
    command: 'bash',
    args: [path.join(PKG, 'engine', 'factory.sh'), task.rel, ...(opts.wait === false ? ['--no-wait'] : [])],
    options: { cwd: task.root, env: { ...process.env, SGB_HOME: PKG } },
  };
}

/** What the CLI prints when the engine stops at a wait with --no-wait. @param {number} n the task number */
export function waitingMessage(n) {
  return `\nWaiting on you. Decide with sgb approve ${n} or sgb changes ${n} "<note>", then sgb run ${n}`;
}
