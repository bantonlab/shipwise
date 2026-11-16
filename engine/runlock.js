// @ts-check
/**
 * One engine run per task at a time. The lock is `runs/task-<N>/raw/run.lock`: inside the task's
 * run folder, but in raw/, which is gitignored, so the engine's `git add -A` checkpoints never commit it.
 *
 * The holder rewrites `heartbeat` (epoch seconds) every few seconds. A lock whose heartbeat is
 * older than STALE_AFTER seconds is stale. That works across machines and containers, where
 * process ids mean nothing (the dashboard in Docker reads locks the host runner writes, and
 * the other way round). On the same host, a dead pid also makes the lock stale at once.
 *
 * The bash launcher (templates/docker/sgb) writes the same format.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { SgbError } from './paths.js';

export const HEARTBEAT_EVERY = 5;
export const STALE_AFTER = 30;

/** @typedef {{ pid: number, by: string, started: string, host: string, heartbeat?: number }} LockInfo */

/** @param {string} dir absolute run folder */
export function lockPath(dir) {
  return path.join(dir, 'raw', 'run.lock');
}

/** @param {number} pid */
function alive(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch (e) {
    return /** @type {NodeJS.ErrnoException} */ (e).code === 'EPERM';
  }
}

const now = () => Math.floor(Date.now() / 1000);

/**
 * The live lock, or null. Stale locks (old heartbeat, or a dead pid on this host) are removed.
 * @param {string} dir @returns {LockInfo | null}
 */
export function readLock(dir) {
  const file = lockPath(dir);
  /** @type {LockInfo} */
  let info;
  try {
    info = JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {
    return null;
  }
  const deadHere = info.host === os.hostname() && !alive(info.pid);
  const silent = typeof info.heartbeat === 'number' && now() - info.heartbeat > STALE_AFTER;
  if (deadHere || silent) {
    fs.rmSync(file, { force: true });
    return null;
  }
  return info;
}

/**
 * Take the run lock or throw. Returns the lock with `update(pid)` (record the engine's pid once
 * it's spawned) and `release()`. The heartbeat runs on a timer until release.
 * @param {string} dir @param {string} by who is running it, e.g. "cli" or "dashboard"
 */
export function acquireLock(dir, by) {
  const file = lockPath(dir);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const started = new Date().toISOString();
  let pid = process.pid;
  const body = () => `${JSON.stringify({ pid, by, started, host: os.hostname(), heartbeat: now() })}\n`;
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      fs.writeFileSync(file, body(), { flag: 'wx' });
      const beat = setInterval(() => {
        try {
          fs.writeFileSync(file, body());
        } catch {
          /* run folder removed */
        }
      }, HEARTBEAT_EVERY * 1000);
      beat.unref();
      return {
        /** @param {number} p */
        update(p) {
          pid = p;
          fs.writeFileSync(file, body());
        },
        release() {
          clearInterval(beat);
          fs.rmSync(file, { force: true });
        },
      };
    } catch (e) {
      if (/** @type {NodeJS.ErrnoException} */ (e).code !== 'EEXIST') throw e;
      const held = readLock(dir);
      if (held) throw new SgbError(`${path.basename(dir).replace('task-', 'Task ')} is already running (pid ${held.pid}, started by ${held.by} at ${held.started})`, 409);
    }
  }
  throw new SgbError(`could not take the run lock at ${file}`, 409);
}
