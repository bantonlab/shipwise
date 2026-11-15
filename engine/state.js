// @ts-check
/**
 * Reading a task's state: state.json, cost from runs/*.json, and the status line `sgb status` prints.
 * Only the engine writes state.json.
 */
import fs from 'node:fs';
import path from 'node:path';
import { readFrontmatter } from './frontmatter.js';
import { listTaskDirs } from './paths.js';
import { readLock } from './runlock.js';
import { taskWorkflowName } from './workflow.js';

/**
 * @typedef {{
 *   workflow?: string, node?: string, waiting_on?: string | null, waiting_kind?: 'gate' | 'stuck' | null,
 *   waiting_outcome?: string | null, counts?: Record<string, number>, cycle?: number,
 *   flags?: Record<string, boolean>, last_bundles?: string[], base_sha?: string, review_base?: string,
 *   last_log?: string | null, last_review?: string | null, builder_session?: string | null
 * }} State
 */

/** @param {string} dir absolute task folder @returns {State | null} */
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

/** The step `sgb status` shows. @param {string} dir @param {State | null} s */
export function stageLabel(dir, s) {
  return s?.node ?? (readFrontmatter(path.join(dir, 'spec.md'), 'status') === 'approved' ? 'ready to run' : 'spec draft');
}

/**
 * One entry per raw claude run in runs/: label, start time and cost.
 * File names are `<YYYYmmdd-HHMMSS>-<pid>-<rand>-<label>.json` (see ask() in factory.sh).
 * @param {string} dir
 * @returns {{ file: string, label: string, time: string, cost: number }[]}
 */
export function readRuns(dir) {
  const runs = path.join(dir, 'runs');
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
    out.push({ file: `runs/${f}`, label: m?.[3] ?? f.replace(/\.json$/, ''), time: m ? m[1] + m[2] : '', cost });
  }
  return out;
}

/** Total spend, summed like the engine's spent(): rounded to cents. @param {string} dir */
export function taskCost(dir) {
  return Math.round(readRuns(dir).reduce((a, r) => a + r.cost, 0) * 100) / 100;
}

/** Newest modification time of any file in the task folder, as epoch ms. @param {string} dir */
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
 * Summaries of the tasks `sgb status` lists.
 * @param {string} root @param {{ user?: string, all?: boolean }} [opts]
 */
export function listTasks(root, opts = {}) {
  return listTaskDirs(root, opts).map((t) => {
    const s = readState(t.abs);
    return {
      user: t.user,
      task: t.task,
      rel: t.rel,
      stage: stageLabel(t.abs, s),
      workflow: s?.workflow ?? taskWorkflowName(t.abs),
      node: s?.node ?? null,
      waiting_on: s?.waiting_on ?? null,
      waiting_kind: s?.waiting_kind ?? null,
      cost: taskCost(t.abs),
      lastActivity: lastActivity(t.abs),
      running: readLock(t.abs),
    };
  });
}

/**
 * A run's path through its workflow, from factory.log: steps visited, arrows taken
 * ("from->to"), and the most recent log lines.
 * @param {string} dir absolute task folder @param {number} [tail] how many log lines to return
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
    const adv = msg.match(/^-> (\S+)$/);
    if (adv) {
      if (prev) taken.add(`${prev}->${adv[1]}`);
      visited.add(adv[1]);
      prev = adv[1];
    }
  }
  return { visited: [...visited], taken: [...taken], log: lines.slice(-tail) };
}
