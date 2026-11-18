#!/usr/bin/env node
/**
 * shipwise Stop hook: keeps a /shipwise run going until it hands off or asks for the user.
 *
 * Claude Code runs this when the main agent is about to stop. If this session has a ship run
 * whose run.json says "status": "running", the stop is blocked and Claude is told to carry on.
 * The shipwise skill sets "waiting" before it asks the user anything and "review" when it hands
 * off, so those stops go through.
 *
 * This file is installed on its own into user repos as .claude/hooks/shipwise-stop.mjs, so it
 * uses Node built-ins only and imports nothing from shipwise's lib/.
 */
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

/**
 * How many times in a row the hook blocks a stop at one stage before letting it through.
 *
 * A run that's stuck (Claude keeps stopping without moving the stage on) would otherwise be
 * blocked forever, so after this many blocks the user gets the session back.
 */
const MAX_BLOCKS_PER_STAGE = 3;

/**
 * The parts of a run's run.json the hook reads.
 *
 * @typedef {object} RunFile
 * @property {number} [task] - The task number.
 * @property {string} [session] - The Claude Code session the run belongs to.
 * @property {string} [status] - running, waiting or review.
 * @property {string} [stage] - The stage the run is at.
 */

/**
 * The hook's own count of blocks at a stage, kept next to run.json as .stop-hook.json.
 *
 * @typedef {object} StopCounter
 * @property {string} [stage] - The stage the blocks were counted at.
 * @property {number} count - How many stops have been blocked at that stage.
 */

/**
 * What the hook prints to block a stop, in Claude Code's Stop hook format.
 *
 * @typedef {object} StopDecision
 * @property {'block'} decision - Always "block": allowing a stop is printing nothing.
 * @property {string} reason - What Claude is told to do instead of stopping.
 */

/**
 * Whether to block this session's stop, and why.
 *
 * Looks through every user's runs for one that belongs to this session and is still running.
 * Each block at a stage is counted; past MAX_BLOCKS_PER_STAGE the count is cleared and the
 * stop allowed, so the next stop at that stage starts counting again.
 *
 * @param {string} root - The project root.
 * @param {string} session - The Claude Code session id.
 * @returns {StopDecision | null} The block to print, or null to allow the stop.
 */
export function decide(root, session) {
  const tasksDir = path.join(root, 'shipwise', 'tasks');

  for (const user of safeList(tasksDir)) {
    const runsDir = path.join(tasksDir, user, 'runs');

    for (const name of safeList(runsDir)) {
      const runDir = path.join(runsDir, name);
      /** @type {RunFile | null} */
      const run = readJson(path.join(runDir, 'run.json'));
      if (!run || run.session !== session || run.status !== 'running') continue;

      const counterFile = path.join(runDir, '.stop-hook.json');
      /** @type {StopCounter | null} */
      const last = readJson(counterFile);
      const count = last && last.stage === run.stage ? last.count + 1 : 1;
      if (count > MAX_BLOCKS_PER_STAGE) {
        fs.rmSync(counterFile, { force: true });
        return null;
      }
      fs.writeFileSync(counterFile, JSON.stringify({ stage: run.stage, count }));

      const rel = path.relative(root, runDir);
      return {
        decision: 'block',
        reason: `Task ${run.task} is still running (stage: ${run.stage}). `
          + 'Carry on with the shipwise skill from that stage. '
          + `If you need the user, first set "status": "waiting" in ${rel}/run.json `
          + 'with the reason in "note".',
      };
    }
  }

  return null;
}

/**
 * The entries of a folder, or none when it's missing or unreadable.
 *
 * @param {string} dir - The folder to list.
 * @returns {string[]} The entry names.
 */
function safeList(dir) {
  try {
    return fs.readdirSync(dir);
  } catch {
    return [];
  }
}

/**
 * A JSON file's contents, or null when it's missing or isn't valid JSON.
 *
 * @param {string} file - The file to read.
 * @returns {any} The parsed value, or null.
 */
function readJson(file) {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {
    return null;
  }
}

/**
 * Runs the hook as Claude Code calls it: the hook input as JSON on stdin, the decision as JSON
 * on stdout, nothing printed to allow the stop.
 */
function main() {
  try {
    const input = JSON.parse(fs.readFileSync(0, 'utf8') || '{}');
    const root = process.env.CLAUDE_PROJECT_DIR || input.cwd || process.cwd();
    const result = input.session_id ? decide(root, input.session_id) : null;
    if (result) process.stdout.write(JSON.stringify(result));
  } catch {
    // Any error allows the stop: a broken hook must never trap the user in a session, and the
    // error itself isn't needed, since printing nothing is how a Stop hook says "go ahead".
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main();
}
