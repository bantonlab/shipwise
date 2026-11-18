#!/usr/bin/env node
// shipwise Stop hook: keeps a /shipwise run going until it hands off or asks for the user.
//
// Claude Code runs this when the main agent is about to stop. If this session has a ship run
// whose run.json says "status": "running", the stop is blocked and Claude is told to carry on.
// The shipwise skill sets "waiting" before it asks the user anything and "review" when it hands
// off, so those stops go through. After 3 blocks at the same stage, the stop is allowed, so a
// stuck run can't loop. Any error allows the stop: this hook must never break a session.
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const MAX_BLOCKS_PER_STAGE = 3;

/** @param {string} root @param {string} session */
export function decide(root, session) {
  const tasks = path.join(root, 'shipwise', 'tasks');
  for (const user of safeList(tasks)) {
    const runs = path.join(tasks, user, 'runs');
    for (const name of safeList(runs)) {
      const dir = path.join(runs, name);
      const run = readJson(path.join(dir, 'run.json'));
      if (!run || run.session !== session || run.status !== 'running') continue;
      const counterFile = path.join(dir, '.stop-hook.json');
      const last = readJson(counterFile);
      const count = last && last.stage === run.stage ? last.count + 1 : 1;
      if (count > MAX_BLOCKS_PER_STAGE) {
        fs.rmSync(counterFile, { force: true });
        return null;
      }
      fs.writeFileSync(counterFile, JSON.stringify({ stage: run.stage, count }));
      const rel = path.relative(root, dir);
      return {
        decision: 'block',
        reason: `Task ${run.task} is still running (stage: ${run.stage}). Carry on with the shipwise skill from that stage. `
          + `If you need the user, first set "status": "waiting" in ${rel}/run.json with the reason in "note".`,
      };
    }
  }
  return null;
}

/** @param {string} dir */
function safeList(dir) {
  try {
    return fs.readdirSync(dir);
  } catch {
    return [];
  }
}

/** @param {string} file */
function readJson(file) {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {
    return null;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const input = JSON.parse(fs.readFileSync(0, 'utf8') || '{}');
    const root = process.env.CLAUDE_PROJECT_DIR || input.cwd || process.cwd();
    const result = input.session_id ? decide(root, input.session_id) : null;
    if (result) process.stdout.write(JSON.stringify(result));
  } catch {
    // allow the stop
  }
}
