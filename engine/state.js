// @ts-check
/**
 * Reading a task's run: state.json, cost from raw/*.json, and the status line `sgb status` prints.
 * All of it lives in the task's run folder, runs/task-<N>/. Only the engine writes state.json.
 */
import fs from 'node:fs';
import path from 'node:path';
import { listTaskDirs, listUsers, runRel } from './paths.js';
import { readLock } from './runlock.js';
import { findTask, listTasksFile, sectionResult, sectionWorkflow } from './tasks.js';

/**
 * @typedef {{
 *   workflow?: string, node?: string, waiting_on?: string | null, waiting_kind?: 'gate' | 'stuck' | null,
 *   waiting_outcome?: string | null, counts?: Record<string, number>,
 *   flags?: Record<string, boolean>, base_sha?: string, feedback?: { from: string, text: string } | null,
 *   inputs?: Record<string, string>, outputs?: Record<string, Record<string, string>>,
 *   stack?: { workflow: string, step: string }[],
 *   last_log?: string | null, builder_session?: string | null,
 *   api_billing?: boolean
 * }} State  api_billing: billed per token (an API key or cloud provider), not a subscription
 */

/** @param {string} dir absolute run folder @returns {State | null} */
export function readState(dir) {
  try {
    // List the folder first. Through Docker Desktop's shared folders, a file the host replaced
    // by rename (the engine writes state.json with jq > tmp && mv) can read stale until its
    // folder is listed again; listing refreshes it, and the task's other files with it.
    fs.readdirSync(dir);
  } catch {
    return null;
  }
  try {
    return JSON.parse(fs.readFileSync(path.join(dir, 'state.json'), 'utf8'));
  } catch {
    return null;
  }
}

/**
 * One entry per raw claude run in raw/: label, start time and cost.
 * File names are `<YYYYmmdd-HHMMSS>-<pid>-<rand>-<label>.json` (see ask() in factory.sh).
 * @param {string} dir
 * @returns {{ file: string, label: string, time: string, cost: number }[]}
 */
export function readRuns(dir) {
  const runs = path.join(dir, 'raw');
  if (!fs.existsSync(runs)) return [];
  const out = [];
  for (const f of fs.readdirSync(runs).sort()) {
    if (!f.endsWith('.json')) continue;
    const m = f.match(/^(\d{8})-(\d{6})-\d+-\d+-(.+)\.json$/);
    let cost = 0;
    try {
      cost = Number(JSON.parse(fs.readFileSync(path.join(runs, f), 'utf8')).total_cost_usd) || 0;
    } catch {
      /* a run still writing, or a failed run: no cost yet */
    }
    out.push({ file: `raw/${f}`, label: m?.[3] ?? f.replace(/\.json$/, ''), time: m ? m[1] + m[2] : '', cost });
  }
  return out;
}

/** Total spend, summed like the engine's spent(): rounded to cents. @param {string} dir */
export function taskCost(dir) {
  return Math.round(readRuns(dir).reduce((a, r) => a + r.cost, 0) * 100) / 100;
}

/** Newest modification time of any file in the run folder, as epoch ms (0 before the first run). @param {string} dir */
export function lastActivity(dir) {
  let newest = 0;
  /** @param {string} d */
  const walk = (d) => {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      const p = path.join(d, e.name);
      if (e.isDirectory()) walk(p);
      else if (e.isFile()) newest = Math.max(newest, fs.statSync(p).mtimeMs);
    }
  };
  try {
    walk(dir);
  } catch {
    /* folder vanished mid-scan */
  }
  return newest;
}

/**
 * Summaries of the tasks `sgb status` and the dashboard list: every task in tasks.md, plus every
 * task with a run folder (an archived task can still be running). Newest first.
 * @param {string} root @param {{ user?: string, all?: boolean }} [opts]
 */
export function listTasks(root, opts = {}) {
  const runs = listTaskDirs(root, opts);
  const out = [];
  for (const user of listUsers(root, opts)) {
    const listed = listTasksFile(root, user).filter((t) => t.number);
    const numbers = new Set([...listed.map((t) => /** @type {number} */ (t.number)), ...runs.filter((r) => r.user === user).map((r) => r.number)]);
    for (const n of [...numbers].sort((a, b) => b - a)) {
      const rel = runRel(user, n);
      const abs = path.join(root, rel);
      const s = readState(abs);
      const found = listed.find((t) => t.number === n) ?? findTask(root, user, n);
      out.push({
        user,
        task: `task-${n}`,
        number: n,
        title: found?.title ?? '',
        archived: !listed.some((t) => t.number === n),
        rel,
        // a finished run deletes its folder and leaves a Result line under the task
        stage: s?.node ?? (sectionResult(found?.text ?? '') ? 'done' : 'not started'),
        result: sectionResult(found?.text ?? ''),
        workflow: s?.workflow ?? sectionWorkflow(found?.text ?? ''),
        node: s?.node ?? null,
        waiting_on: s?.waiting_on ?? null,
        waiting_kind: s?.waiting_kind ?? null,
        cost: s?.api_billing ? taskCost(abs) : null, // a subscription isn't billed per token: no cost
        lastActivity: lastActivity(abs),
        running: readLock(abs),
      });
    }
  }
  return out;
}

/**
 * A run's path through its workflow, from factory.log: steps visited, steps skipped (a
 * decision they depend on wasn't made), arrows taken ("from->to"), and the most recent log lines.
 * @param {string} dir absolute run folder @param {number} [tail] how many log lines to return
 */
export function readTrail(dir, tail = 300) {
  let text = '';
  try {
    text = fs.readFileSync(path.join(dir, 'factory.log'), 'utf8');
  } catch {
    /* not run yet */
  }
  const visited = new Set();
  const taken = new Set();
  const skipped = new Set();
  /** @type {{ at: string, text: string }[]} */
  const lines = [];
  let prev = '';
  for (const line of text.split('\n')) {
    if (!line.trim()) continue;
    const m = line.match(/^(\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}) (.*)$/);
    const msg = m ? m[2] : line;
    lines.push({ at: m ? m[1] : '', text: msg });
    const start = msg.match(/^run: workflow \S+ at (\S+)$/);
    if (start) {
      prev = start[1];
      visited.add(prev);
      continue;
    }
    const skip = msg.match(/^skip: (\S+)/);
    if (skip) skipped.add(skip[1]);
    const branch = msg.match(/^branch: (\S+)/); // a step a Parallel step ran
    if (branch) visited.add(branch[1]);
    const adv = msg.match(/^-> (\S+)$/);
    if (adv) {
      if (prev) taken.add(`${prev}->${adv[1]}`);
      visited.add(adv[1]);
      prev = adv[1];
    }
  }
  return { visited: [...visited], taken: [...taken], skipped: [...skipped], log: lines.slice(-tail) };
}
