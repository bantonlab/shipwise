// Reads what /shipwise and /shipwise-retro leave in a repo: run folders in progress and scores.jsonl.
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';

export const DIR = 'shipwise';

/** Run git; trimmed stdout, or '' on failure. @param {string[]} args @param {string} cwd */
export function git(args, cwd) {
  const r = spawnSync('git', args, { cwd, encoding: 'utf8' });
  return r.status === 0 ? r.stdout.trim() : '';
}

/** The repo root containing cwd, or null outside a repo. @param {string} cwd */
export function repoRoot(cwd) {
  return git(['rev-parse', '--show-toplevel'], cwd) || null;
}

/** The task folder name: SHIPWISE_USER, else git user.name, made folder-safe. Same rule as the `shipwise` skill. @param {string} cwd */
export function userSlug(cwd) {
  const raw = process.env.SHIPWISE_USER || git(['config', 'user.name'], cwd);
  const slug = raw.toLowerCase().replace(/[^a-z0-9._-]+/g, '-').replace(/^-+|-+$/g, '');
  return slug && slug !== '.' && slug !== '..' ? slug : 'username';
}

/**
 * @typedef {{ task: number, title?: string, status?: string, stage?: string, note?: string,
 *   updated?: string, branch?: string, user: string, dir: string }} Run
 */

/** Every run folder with a readable run.json, newest update first. @param {string} root @returns {Run[]} */
export function listRuns(root) {
  const tasks = path.join(root, DIR, 'tasks');
  /** @type {Run[]} */
  const runs = [];
  for (const user of list(tasks)) {
    const runsDir = path.join(tasks, user, 'runs');
    for (const name of list(runsDir)) {
      const dir = path.join(runsDir, name);
      try {
        const run = JSON.parse(fs.readFileSync(path.join(dir, 'run.json'), 'utf8'));
        if (run && typeof run === 'object') runs.push({ ...run, user, dir: path.relative(root, dir) });
      } catch {
        // a run folder without a readable run.json isn't shown
      }
    }
  }
  return runs.sort((a, b) => String(b.updated ?? '').localeCompare(String(a.updated ?? '')));
}

/**
 * @typedef {{ found?: number, fixed?: number, rejected?: number, missed?: number }} SkillCounts
 * @typedef {{ ai?: number | null, user?: number | null }} DimensionScore
 * @typedef {{ date: string, user?: string, task?: number, title?: string,
 *   rubric?: Record<string, DimensionScore>, skills?: Record<string, SkillCounts>,
 *   escaped?: number, controls?: string[], edits?: string[], note?: string }} Score
 *   escaped: defects the user found after the handoff. controls: how each lesson was locked in,
 *   as "<level>: <what>" with level prevent | test | review | manual (see the retro's control ladder).
 * @typedef {{ id: string, title: string }} Dimension
 */

/** How many recent retros the averages and accuracy figures look at. */
export const WINDOW = 10;

/** scores.jsonl records, oldest first; unreadable lines are skipped. @param {string} root @returns {Score[]} */
export function readScores(root) {
  let text = '';
  try {
    text = fs.readFileSync(path.join(root, DIR, 'scores.jsonl'), 'utf8');
  } catch {
    return [];
  }
  /** @type {Score[]} */
  const out = [];
  for (const line of text.split('\n')) {
    if (!line.trim()) continue;
    try {
      const r = JSON.parse(line);
      if (r && typeof r === 'object' && typeof r.date === 'string') out.push(r);
    } catch {
      // skip
    }
  }
  return out.sort((a, b) => a.date.localeCompare(b.date));
}

/**
 * The rubric's dimensions, in its order: each "## <id>: <title>" heading in rubric.md. Ids that
 * only appear in scores.jsonl (a dimension since removed) follow, titled by their id.
 * @param {string} root @param {Score[]} [scores]
 * @returns {Dimension[]}
 */
export function readRubric(root, scores = []) {
  /** @type {Dimension[]} */
  const dims = [];
  try {
    const text = fs.readFileSync(path.join(root, DIR, 'rubric.md'), 'utf8');
    for (const m of text.matchAll(/^## ([a-z0-9_-]+):[ \t]*(.+?)[ \t]*$/gm)) dims.push({ id: m[1], title: m[2] });
  } catch {
    // no rubric: fall back to the ids in scores.jsonl
  }
  for (const s of scores) {
    for (const id of Object.keys(s.rubric ?? {})) if (!dims.some((d) => d.id === id)) dims.push({ id, title: id });
  }
  return dims;
}

/** @param {unknown} v @returns {v is number} */
function isScore(v) {
  return typeof v === 'number' && Number.isFinite(v);
}

/** The mean of one side's scores across a retro's dimensions, or null if it gave none. @param {Score} s @param {'ai' | 'user'} who */
export function overall(s, who) {
  const given = Object.values(s.rubric ?? {}).map((d) => d?.[who]).filter(isScore);
  return given.length ? given.reduce((a, b) => a + b, 0) / given.length : null;
}

/** @param {number[]} xs */
function mean(xs) {
  return xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null;
}

/**
 * Per rubric dimension over the last WINDOW retros that scored it: the user's average, the
 * self-score's average, and how far apart they are (mean absolute gap, and bias: positive
 * when the self-score is higher than the user's).
 * @param {Score[]} scores @param {Dimension[]} dims
 */
export function dimensionStats(scores, dims) {
  return dims.map((d) => {
    const scored = scores.map((s) => s.rubric?.[d.id]).filter((x) => x && (isScore(x.ai) || isScore(x.user))).slice(-WINDOW);
    const pairs = scored.filter((x) => isScore(x?.ai) && isScore(x?.user)).map((x) => [/** @type {number} */ (x?.ai), /** @type {number} */ (x?.user)]);
    return {
      ...d,
      n: scored.length,
      user: mean(scored.map((x) => x?.user).filter(isScore)),
      ai: mean(scored.map((x) => x?.ai).filter(isScore)),
      gap: mean(pairs.map(([a, u]) => Math.abs(a - u))),
      bias: mean(pairs.map(([a, u]) => a - u)),
      pairs: pairs.length,
    };
  });
}

/**
 * The figures over the last WINDOW retros. Self-score gap: the mean absolute difference between
 * the self-score and the user's score. Precision: the share of review findings that held up
 * (not rejected). Recall: the share of all real defects the reviews caught, counting those the
 * user or the scorer found later as missed. First-pass yield: the share of tasks where the user
 * found no defect. Escapes: defects the user found, per task.
 * @param {Score[]} scores
 */
export function accuracy(scores) {
  const recent = scores.slice(-WINDOW);
  const gaps = recent.flatMap((s) => Object.values(s.rubric ?? {}))
    .filter((d) => isScore(d?.ai) && isScore(d?.user))
    .map((d) => Math.abs(/** @type {number} */ (d.ai) - /** @type {number} */ (d.user)));
  let found = 0, valid = 0, missed = 0;
  for (const s of recent) {
    for (const c of Object.values(s.skills ?? {})) {
      found += num(c?.found);
      valid += Math.max(0, num(c?.found) - num(c?.rejected));
      missed += num(c?.missed);
    }
  }
  const escaped = recent.map((s) => s.escaped).filter((n) => typeof n === 'number' && n >= 0).map(Number);
  return {
    retros: recent.length,
    gap: mean(gaps),
    precision: found ? valid / found : null,
    recall: valid + missed ? valid / (valid + missed) : null,
    yield: escaped.length ? escaped.filter((n) => n === 0).length / escaped.length : null,
    escapes: mean(escaped),
  };
}

/**
 * Per-skill totals across all retros, weakest first (most misses, then most rejected findings).
 * Precision and recall as in accuracy(), per skill.
 * @param {Score[]} scores
 */
export function skillStats(scores) {
  /** @type {Map<string, { skill: string, runs: number, found: number, fixed: number, rejected: number, missed: number, lastEdit: string }>} */
  const stats = new Map();
  for (const s of scores) {
    for (const [skill, c] of Object.entries(s.skills ?? {})) {
      const row = stats.get(skill) ?? { skill, runs: 0, found: 0, fixed: 0, rejected: 0, missed: 0, lastEdit: '' };
      row.runs += 1;
      row.found += num(c?.found);
      row.fixed += num(c?.fixed);
      row.rejected += num(c?.rejected);
      row.missed += num(c?.missed);
      stats.set(skill, row);
    }
    for (const edit of s.edits ?? []) {
      const skill = String(edit).split(':')[0].trim();
      const row = stats.get(skill);
      if (row) row.lastEdit = s.date;
    }
  }
  return [...stats.values()]
    .map((r) => {
      const valid = Math.max(0, r.found - r.rejected);
      return { ...r, precision: r.found ? valid / r.found : null, recall: valid + r.missed ? valid / (valid + r.missed) : null };
    })
    .sort((a, b) => b.missed - a.missed || b.rejected - a.rejected || b.runs - a.runs || a.skill.localeCompare(b.skill));
}

/** The last time rubric.md was edited by a retro, or ''. @param {Score[]} scores */
export function lastRubricEdit(scores) {
  let last = '';
  for (const s of scores) if ((s.edits ?? []).some((e) => String(e).split(':')[0].trim() === 'rubric')) last = s.date;
  return last;
}

/** @param {unknown} v */
function num(v) {
  return typeof v === 'number' && Number.isFinite(v) ? v : 0;
}

/** @param {string} dir */
function list(dir) {
  try {
    return fs.readdirSync(dir).sort();
  } catch {
    return [];
  }
}
