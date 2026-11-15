// @ts-check
/**
 * How to start the engine for a task. `sgb run` spawns exactly this.
 */
import fs from 'node:fs';
import path from 'node:path';
import { PKG, SgbError } from './paths.js';

/** Engine exit codes (see factory.sh). */
export const EXIT = { DONE: 0, ERROR: 1, WAITING: 10 };

/**
 * The command, arguments and options for one engine run.
 * @param {import('./paths.js').Task} task @param {{ wait?: boolean }} [opts] wait: false exits 10 at the first wait
 */
export function engineCommand(task, opts = {}) {
  if (!fs.existsSync(path.join(task.abs, 'spec.md'))) {
    throw new SgbError(`${task.rel}/spec.md not found. Create the task with sgb new ${task.name}`, 409);
  }
  return {
    command: 'bash',
    args: [path.join(PKG, 'engine', 'factory.sh'), task.rel, ...(opts.wait === false ? ['--no-wait'] : [])],
    options: { cwd: task.root, env: { ...process.env, SGB_HOME: PKG } },
  };
}

/** What the CLI prints when the engine stops at a wait with --no-wait. @param {string} rel */
export function waitingMessage(rel) {
  const n = path.basename(rel);
  return `\nWaiting on you. Decide with sgb approve ${n} or sgb changes ${n} "<note>", then sgb run ${n}`;
}
