/**
 * Reads what /shipwise leaves in a repo: run folders in progress and
 * scores.jsonl. Also the rubric's dimensions, and the figures the report and `shipwise status`
 * show: how close the self-score is to the user's, and how well the review skills do.
 */
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';

/** The folder shipwise keeps everything in, at the repo root. */
export const DIR = 'shipwise';

/**
 * How many recent retros the averages and accuracy figures look at.
 *
 * Only the recent ones, so the figures follow the rubric and skills as they are now rather than
 * being held down by retros from before they were sharpened.
 */
export const WINDOW = 10;

/**
 * A run in progress, from its run.json, plus where it was found.
 *
 * @typedef {object} Run
 * @property {number} task - The task number.
 * @property {string} [title] - The task's title.
 * @property {string} [status] - running, waiting or review.
 * @property {string} [stage] - The stage the run is at.
 * @property {string} [note] - What the run last said about itself.
 * @property {string} [updated] - When run.json was last written, as an ISO date.
 * @property {string} [branch] - The git branch the run works on.
 * @property {string} user - The task folder the run is under.
 * @property {string} dir - The run folder, relative to the repo root.
 */

/**
 * What one review skill did on one task, as the retro counted it.
 *
 * @typedef {object} SkillCounts
 * @property {number} [found] - Findings it reported.
 * @property {number} [fixed] - Findings that were fixed.
 * @property {number} [rejected] - Findings that turned out wrong.
 * @property {number} [missed] - Real defects it should have caught and didn't.
 */

/**
 * One rubric dimension's scores in one retro, 1 to 5.
 *
 * @typedef {object} DimensionScore
 * @property {number | null} [ai] - The self-score.
 * @property {number | null} [user] - The user's score.
 */

/**
 * One retro: a line of scores.jsonl.
 *
 * @typedef {object} Score
 * @property {string} date - When the retro ran, YYYY-MM-DD.
 * @property {string} [user] - Whose task it was.
 * @property {number} [task] - The task number.
 * @property {string} [title] - The task's title.
 * @property {Record<string, DimensionScore>} [rubric] - Scores per rubric dimension id.
 * @property {Record<string, SkillCounts>} [skills] - Counts per review skill id.
 * @property {number} [escaped] - Defects the user found after the handoff.
 * @property {string[]} [controls] - How each lesson was locked in, as "<level>: <what>" with
 *   level prevent | test | review | manual (see the retro's control ladder).
 * @property {string[]} [edits] - What the retro changed, as "<skill or rubric>: <what>".
 * @property {string} [note] - The lesson, in a line.
 */

/**
 * A rubric dimension.
 *
 * @typedef {object} Dimension
 * @property {string} id - The id scores.jsonl uses.
 * @property {string} title - The heading in rubric.md, or the id when it's no longer there.
 */

/**
 * One dimension's figures over its last WINDOW scored retros.
 *
 * @typedef {object} DimensionStats
 * @property {string} id - The dimension's id.
 * @property {string} title - The dimension's title.
 * @property {number} n - Retros that scored it, on either side.
 * @property {number | null} user - The user's average score.
 * @property {number | null} ai - The self-score's average.
 * @property {number | null} gap - The mean absolute difference between the two.
 * @property {number | null} bias - The mean difference: positive when the self-score is higher.
 * @property {number} pairs - Retros where both sides scored it.
 */

/**
 * The headline figures over the last WINDOW retros. Each is null when there's nothing to
 * measure it on.
 *
 * @typedef {object} Accuracy
 * @property {number} retros - How many retros the figures cover.
 * @property {number | null} gap - Self-score gap: the mean absolute difference between the
 *   self-score and the user's score.
 * @property {number | null} precision - The share of review findings that held up.
 * @property {number | null} recall - The share of real defects the reviews caught.
 * @property {number | null} yield - First-pass yield: the share of tasks where the user found
 *   no defect.
 * @property {number | null} escapes - Defects the user found, per task.
 */

/**
 * One review skill's totals across all retros.
 *
 * @typedef {object} SkillTotals
 * @property {string} skill - The skill id.
 * @property {number} runs - Retros that counted it.
 * @property {number} found - Findings it reported.
 * @property {number} fixed - Findings that were fixed.
 * @property {number} rejected - Findings that turned out wrong.
 * @property {number} missed - Real defects it didn't catch.
 * @property {string} lastEdit - The date a retro last edited it, or ''.
 */

/**
 * One review skill's totals with its precision and recall, as in accuracy().
 *
 * @typedef {object} SkillStats
 * @property {string} skill - The skill id.
 * @property {number} runs - Retros that counted it.
 * @property {number} found - Findings it reported.
 * @property {number} fixed - Findings that were fixed.
 * @property {number} rejected - Findings that turned out wrong.
 * @property {number} missed - Real defects it didn't catch.
 * @property {string} lastEdit - The date a retro last edited it, or ''.
 * @property {number | null} precision - The share of its findings that held up.
 * @property {number | null} recall - The share of real defects it caught.
 */

// ---------------------------------------------------------------------------------------------
// The repo

/**
 * Runs git.
 *
 * @param {string[]} args - The git arguments.
 * @param {string} cwd - Where to run it.
 * @returns {string} Trimmed stdout, or '' when git fails.
 */
export function git(args, cwd) {
  const result = spawnSync('git', args, { cwd, encoding: 'utf8' });
  return result.status === 0 ? result.stdout.trim() : '';
}

/**
 * The repo root containing a folder.
 *
 * @param {string} cwd - Any folder.
 * @returns {string | null} The root, or null outside a repo.
 */
export function repoRoot(cwd) {
  return git(['rev-parse', '--show-toplevel'], cwd) || null;
}

/**
 * The task folder name: SHIPWISE_USER, else git's user.name, made safe for a folder name.
 *
 * Uses the same rule as the shipwise skill, so both find the same folder.
 *
 * @param {string} cwd - Any folder inside the repo.
 * @returns {string} The slug, or "username" when there's nothing usable.
 */
export function userSlug(cwd) {
  const raw = process.env.SHIPWISE_USER || git(['config', 'user.name'], cwd);
  const slug = raw
    .toLowerCase()
    .replace(/[^a-z0-9._-]+/g, '-')
    .replace(/^-+|-+$/g, '');

  return slug && slug !== '.' && slug !== '..' ? slug : 'username';
}

// ---------------------------------------------------------------------------------------------
// Runs, scores and the rubric

/**
 * Every run folder with a readable run.json, across all task folders.
 *
 * @param {string} root - The repo root.
 * @returns {Run[]} The runs, most recently updated first.
 */
export function listRuns(root) {
  const tasks = path.join(root, DIR, 'tasks');
  /** @type {Run[]} */
  const runs = [];

  for (const user of sortedEntries(tasks)) {
    const runsDir = path.join(tasks, user, 'runs');
    for (const name of sortedEntries(runsDir)) {
      const dir = path.join(runsDir, name);
      try {
        const run = JSON.parse(fs.readFileSync(path.join(dir, 'run.json'), 'utf8'));
        if (run && typeof run === 'object') {
          runs.push({ ...run, user, dir: path.relative(root, dir) });
        }
      } catch {
        // a run folder without a readable run.json isn't shown
      }
    }
  }

  return runs.sort((a, b) => String(b.updated ?? '').localeCompare(String(a.updated ?? '')));
}

/**
 * The records in scores.jsonl. Lines that aren't a JSON object with a date are skipped.
 *
 * @param {string} root - The repo root.
 * @returns {Score[]} The records, oldest first; none when there's no scores.jsonl.
 */
export function readScores(root) {
  let text = '';
  try {
    text = fs.readFileSync(path.join(root, DIR, 'scores.jsonl'), 'utf8');
  } catch {
    return [];
  }

  /** @type {Score[]} */
  const scores = [];
  for (const line of text.split('\n')) {
    if (!line.trim()) continue;
    try {
      const record = JSON.parse(line);
      if (record && typeof record === 'object' && typeof record.date === 'string') {
        scores.push(record);
      }
    } catch {
      // a line that isn't JSON is skipped
    }
  }

  return scores.sort((a, b) => a.date.localeCompare(b.date));
}

/** A dimension heading in rubric.md: "## <id>: <title>". */
const RUBRIC_HEADING = /^## ([a-z0-9_-]+):[ \t]*(.+?)[ \t]*$/gm;

/**
 * The rubric's dimensions, in rubric.md's order.
 *
 * Ids that only appear in scores.jsonl (a dimension since removed) follow, titled by their id,
 * so their history still shows.
 *
 * @param {string} root - The repo root.
 * @param {Score[]} [scores] - The retros, for ids no longer in rubric.md.
 * @returns {Dimension[]} The dimensions.
 */
export function readRubric(root, scores = []) {
  /** @type {Dimension[]} */
  const dims = [];
  try {
    const text = fs.readFileSync(path.join(root, DIR, 'rubric.md'), 'utf8');
    for (const match of text.matchAll(RUBRIC_HEADING)) {
      dims.push({ id: match[1], title: match[2] });
    }
  } catch {
    // no rubric: fall back to the ids in scores.jsonl
  }

  for (const score of scores) {
    for (const id of Object.keys(score.rubric ?? {})) {
      if (!dims.some((dim) => dim.id === id)) dims.push({ id, title: id });
    }
  }

  return dims;
}

// ---------------------------------------------------------------------------------------------
// Figures

/**
 * The mean of one side's scores across a retro's dimensions.
 *
 * @param {Score} score - The retro.
 * @param {'ai' | 'user'} who - Whose scores: the self-score or the user's.
 * @returns {number | null} The mean, or null when that side gave no scores.
 */
export function overall(score, who) {
  const given = Object.values(score.rubric ?? {})
    .map((entry) => entry?.[who])
    .filter(isScore);

  return mean(given);
}

/**
 * Per rubric dimension, over the last WINDOW retros that scored it: the user's average, the
 * self-score's average, and how far apart they are.
 *
 * @param {Score[]} scores - The retros, oldest first.
 * @param {Dimension[]} dims - The rubric's dimensions.
 * @returns {DimensionStats[]} One entry per dimension, in the same order.
 */
export function dimensionStats(scores, dims) {
  return dims.map((dim) => statsFor(dim, scores));
}

/**
 * One dimension's figures, for dimensionStats().
 *
 * @param {Dimension} dim - The dimension.
 * @param {Score[]} scores - The retros, oldest first.
 * @returns {DimensionStats} Its figures over its last WINDOW scored retros.
 */
function statsFor(dim, scores) {
  const scored = scores
    .map((score) => score.rubric?.[dim.id])
    .filter(isScored)
    .slice(-WINDOW);
  const diffs = scored.map(selfScoreDiff).filter(isScore);

  return {
    ...dim,
    n: scored.length,
    user: mean(scored.map((entry) => entry.user).filter(isScore)),
    ai: mean(scored.map((entry) => entry.ai).filter(isScore)),
    gap: mean(diffs.map((diff) => Math.abs(diff))),
    bias: mean(diffs),
    pairs: diffs.length,
  };
}

/**
 * The headline figures over the last WINDOW retros.
 *
 * Precision is the share of review findings that held up, i.e. weren't rejected. Recall is the
 * share of all real defects the reviews caught, counting those the user or the scorer found
 * later as missed. Retros from before the escaped field existed don't count towards yield or
 * escapes.
 *
 * @param {Score[]} scores - The retros, oldest first.
 * @returns {Accuracy} The figures.
 */
export function accuracy(scores) {
  const recent = scores.slice(-WINDOW);

  const gaps = recent
    .flatMap((score) => Object.values(score.rubric ?? {}))
    .map(selfScoreDiff)
    .filter(isScore)
    .map((diff) => Math.abs(diff));

  let found = 0;
  let valid = 0;
  let missed = 0;
  for (const score of recent) {
    for (const counts of Object.values(score.skills ?? {})) {
      found += toCount(counts?.found);
      // only a rejection marks a finding wrong: one left unfixed still pointed at something real
      valid += Math.max(0, toCount(counts?.found) - toCount(counts?.rejected));
      missed += toCount(counts?.missed);
    }
  }

  const escaped = recent
    .map((score) => score.escaped)
    .filter((count) => typeof count === 'number' && count >= 0)
    .map(Number);
  const clean = escaped.filter((count) => count === 0).length;

  return {
    retros: recent.length,
    gap: mean(gaps),
    precision: share(valid, found),
    recall: share(valid, valid + missed),
    yield: share(clean, escaped.length),
    escapes: mean(escaped),
  };
}

/**
 * Per-skill totals across all retros, with precision and recall as in accuracy().
 *
 * @param {Score[]} scores - The retros, oldest first.
 * @returns {SkillStats[]} One entry per skill, weakest first.
 */
export function skillStats(scores) {
  /** @type {Map<string, SkillTotals>} */
  const totals = new Map();

  for (const score of scores) {
    for (const [skill, counts] of Object.entries(score.skills ?? {})) {
      const row = totals.get(skill) ?? {
        skill, runs: 0, found: 0, fixed: 0, rejected: 0, missed: 0, lastEdit: '',
      };
      row.runs += 1;
      row.found += toCount(counts?.found);
      row.fixed += toCount(counts?.fixed);
      row.rejected += toCount(counts?.rejected);
      row.missed += toCount(counts?.missed);
      totals.set(skill, row);
    }

    for (const edit of score.edits ?? []) {
      const row = totals.get(editTarget(edit));
      if (row) row.lastEdit = score.date;
    }
  }

  return [...totals.values()].map(withRates).sort(weakestFirst);
}

/**
 * A skill's totals with its precision and recall added.
 *
 * @param {SkillTotals} totals - The skill's totals.
 * @returns {SkillStats} The totals and rates.
 */
function withRates(totals) {
  const valid = Math.max(0, totals.found - totals.rejected);
  return {
    ...totals,
    precision: share(valid, totals.found),
    recall: share(valid, valid + totals.missed),
  };
}

/**
 * Sort order for skills: most misses first, then most rejected findings, then most runs, then
 * by id.
 *
 * @param {SkillStats} a - One skill.
 * @param {SkillStats} b - The other.
 * @returns {number} Negative when a sorts first.
 */
function weakestFirst(a, b) {
  return b.missed - a.missed
    || b.rejected - a.rejected
    || b.runs - a.runs
    || a.skill.localeCompare(b.skill);
}

/**
 * The last time a retro edited rubric.md.
 *
 * @param {Score[]} scores - The retros, oldest first.
 * @returns {string} The retro's date, or '' when none did.
 */
export function lastRubricEdit(scores) {
  let last = '';
  for (const score of scores) {
    if ((score.edits ?? []).some((edit) => editTarget(edit) === 'rubric')) last = score.date;
  }

  return last;
}

// ---------------------------------------------------------------------------------------------
// Helpers

/**
 * Whether a value is a usable score: a finite number.
 *
 * @param {unknown} value - The value to check.
 * @returns {value is number} True for a finite number.
 */
function isScore(value) {
  return typeof value === 'number' && Number.isFinite(value);
}

/**
 * Whether a retro scored a dimension on at least one side.
 *
 * @param {DimensionScore | undefined} entry - The dimension's scores in one retro.
 * @returns {entry is DimensionScore} True when either side gave a score.
 */
function isScored(entry) {
  return Boolean(entry) && (isScore(entry?.ai) || isScore(entry?.user));
}

/**
 * How far the self-score is above the user's on one dimension of one retro.
 *
 * @param {DimensionScore | null | undefined} entry - The dimension's scores in one retro.
 * @returns {number | null} The self-score minus the user's, or null unless both scored it.
 */
function selfScoreDiff(entry) {
  const ai = entry?.ai;
  const user = entry?.user;
  return isScore(ai) && isScore(user) ? ai - user : null;
}

/**
 * The editable thing an entry of a retro's edits names: a skill id, or "rubric".
 *
 * @param {unknown} edit - An entry, "<target>: <what changed>".
 * @returns {string} The target.
 */
function editTarget(edit) {
  return String(edit).split(':')[0].trim();
}

/**
 * The arithmetic mean.
 *
 * @param {number[]} values - The numbers to average.
 * @returns {number | null} The mean, or null when there are none.
 */
function mean(values) {
  if (!values.length) return null;
  return values.reduce((sum, value) => sum + value, 0) / values.length;
}

/**
 * A part as a share of a whole.
 *
 * @param {number} part - The part.
 * @param {number} whole - The whole.
 * @returns {number | null} part / whole, or null when the whole is 0.
 */
function share(part, whole) {
  return whole ? part / whole : null;
}

/**
 * A count from scores.jsonl, where a missing or malformed count means none.
 *
 * @param {unknown} value - The recorded count.
 * @returns {number} The count, or 0 when it isn't a finite number.
 */
function toCount(value) {
  return typeof value === 'number' && Number.isFinite(value) ? value : 0;
}

/**
 * A folder's entries.
 *
 * @param {string} dir - The folder.
 * @returns {string[]} Its entry names, sorted; none when it can't be read.
 */
function sortedEntries(dir) {
  try {
    return fs.readdirSync(dir).sort();
  } catch {
    return [];
  }
}
