/**
 * Tests what shipwise measures from scores.jsonl and runs in progress (lib/runs.js), the HTML
 * report built from it (lib/report.js), and the `shipwise report` and `shipwise status`
 * commands.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { renderReport } from '../lib/report.js';
import {
  accuracy,
  dimensionStats,
  lastRubricEdit,
  listRuns,
  overall,
  readRubric,
  readScores,
  skillStats,
} from '../lib/runs.js';
import { shipwise, tempRepo, writeJson } from './helpers.js';

// Three retros: a full one, one with a skipped dimension, and an old one with a dimension the
// rubric no longer has.
const SCORES = [
  {
    date: '2026-11-01',
    task: 1,
    title: 'Login',
    rubric: {
      spec: { ai: 5, user: 4 },
      bugs: { ai: 5, user: 2 },
      ui: { ai: 4, user: 3 },
      data: { ai: null, user: null },
    },
    skills: {
      'review-core': { found: 4, fixed: 2, rejected: 2, missed: 0 },
      'review-frontend': { found: 1, fixed: 1, missed: 2 },
    },
    edits: ['review-frontend: added FE-11 focus trap', 'rubric: bugs 3 covers inputs past a guard'],
    note: 'FE missed the focus bug',
  },
  {
    date: '2026-11-03',
    task: 2,
    title: 'Export <csv>',
    rubric: {
      spec: { ai: 4, user: 4 },
      bugs: { ai: 4, user: 3 },
      ui: { ai: null, user: null },
    },
    skills: { 'review-core': { found: 2, fixed: 2 } },
  },
  { date: '2026-11-04', task: 3, title: 'Old record', rubric: { legacy: { ai: 3, user: 3 } } },
];

/**
 * Writes SCORES to a repo's scores.jsonl, and a run of task 4 waiting for review.
 *
 * scores.jsonl ends with a line that isn't JSON, which readers must skip.
 *
 * @param {string} dir - A repo with shipwise installed.
 */
function seed(dir) {
  const lines = SCORES.map((score) => JSON.stringify(score)).join('\n');
  fs.writeFileSync(path.join(dir, 'shipwise', 'scores.jsonl'), `${lines}\nnot json\n`);

  const runJson = path.join(dir, 'shipwise', 'tasks', 'test-user', 'runs', 'task-4', 'run.json');
  writeJson(runJson, {
    task: 4,
    title: 'Rate limit',
    status: 'review',
    stage: 'handoff',
    updated: new Date().toISOString(),
  });
}

test('reads the rubric in order, adding ids only scores.jsonl still has', () => {
  const dir = tempRepo();
  shipwise(dir, ['init']);
  seed(dir);

  const ids = readRubric(dir, readScores(dir)).map((dimension) => dimension.id);

  assert.deepEqual(ids, ['spec', 'bugs', 'design', 'ui', 'data', 'tests', 'legacy']);
  assert.equal(readRubric(dir).find((dimension) => dimension.id === 'ui')?.title, 'UI cohesion');
});

test('measures the self-score gap per dimension and overall, and review precision and recall', () => {
  const dir = tempRepo();
  shipwise(dir, ['init']);
  seed(dir);

  const scores = readScores(dir);

  assert.equal(scores.length, 3);
  assert.equal(overall(scores[0], 'user'), 3);
  assert.equal(overall(scores[0], 'ai'), 14 / 3);

  const stats = dimensionStats(scores, readRubric(dir, scores));
  const dims = Object.fromEntries(stats.map((dimension) => [dimension.id, dimension]));
  assert.deepEqual(
    [dims.bugs.user, dims.bugs.ai, dims.bugs.gap, dims.bugs.bias, dims.bugs.n],
    [2.5, 4.5, 2, 2, 2],
  );
  assert.deepEqual([dims.spec.gap, dims.spec.bias], [0.5, 0.5]);
  assert.deepEqual([dims.ui.n, dims.ui.gap, dims.data.n, dims.data.gap], [1, 1, 0, null]);

  // findings 7, rejected 2 → 5 held up; missed 2 → recall 5/7
  const measured = accuracy(scores);
  assert.equal(measured.retros, 3);
  assert.equal(measured.precision, 5 / 7);
  assert.equal(measured.recall, 5 / 7);
  assert.equal(measured.gap, (1 + 3 + 1 + 0 + 1 + 0) / 6);
  // older retros have no escaped field; the measures use the ones that do
  assert.equal(measured.yield, null);

  const withEscapes = [
    ...scores,
    { date: '2026-11-10', escaped: 0 },
    { date: '2026-11-11', escaped: 2 },
    { date: '2026-11-12', escaped: 0 },
  ];
  const withEscapesMeasured = accuracy(withEscapes);
  assert.equal(withEscapesMeasured.yield, 2 / 3);
  assert.equal(withEscapesMeasured.escapes, 2 / 3);

  const skillRows = skillStats(scores).map((stat) => [
    stat.skill,
    stat.found,
    stat.precision,
    stat.missed,
    stat.recall,
    stat.lastEdit,
  ]);
  assert.deepEqual(skillRows, [
    ['review-frontend', 1, 1, 2, 1 / 3, '2026-11-01'],
    ['review-core', 6, 4 / 6, 0, 1, ''],
  ]);
  assert.equal(lastRubricEdit(scores), '2026-11-01');
  assert.deepEqual(
    listRuns(dir).map((run) => [run.task, run.user, run.status]),
    [[4, 'test-user', 'review']],
  );
});

test('the report shows runs, accuracy, the chart, the rubric and the skills, with text escaped', () => {
  const dir = tempRepo();
  shipwise(dir, ['init']);
  seed(dir);
  const scores = readScores(dir);
  // a retro naming a pack skill that isn't available here, and an overridden one
  const withEscapes = [
    ...scores,
    {
      date: '2026-11-10',
      escaped: 1,
      skills: { 'gstack:review': { found: 2, rejected: 1 }, review: { found: 1 } },
    },
  ];
  const skills = [
    {
      id: 'review-core',
      name: 'review-core',
      kind: 'repo',
      pack: '',
      dir: '',
      description: '',
      where: '',
    },
    {
      id: 'review',
      name: 'review',
      kind: 'override',
      pack: 'gstack',
      dir: '',
      description: '',
      where: '',
      upstream: 'changed',
    },
  ];

  const html = renderReport({
    repo: 'demo',
    runs: listRuns(dir),
    scores: withEscapes,
    rubric: readRubric(dir, scores),
    skills: /** @type {any} */ (skills),
    generated: new Date('2026-11-18T10:00:00Z'),
  });

  assert.match(html, /First-pass yield<\/div><div class="tile-value">0%/);
  assert.match(
    html,
    /<code>review<\/code><\/td>\s*<td>gstack, overridden here \(original changed since\)/,
  );
  assert.match(html, /<code>gstack:review<\/code><\/td>\s*<td>gstack \(not available here\)/);
  assert.match(html, /<code>review-core<\/code><\/td>\s*<td>repo/);
  assert.match(html, /Ready for you to test/);
  assert.match(html, /Self-score gap/);
  assert.match(html, /Review precision/);
  assert.match(html, /<svg viewBox/);
  assert.match(html, /Spec conformance/);
  assert.match(html, /self-score 2 high/);
  assert.match(html, /Export &#60;csv&#62;/);
  assert.doesNotMatch(html, /Export <csv>/);
  assert.match(html, /<code>review-frontend<\/code>/);
  assert.doesNotMatch(html, /src="http|href="http/);
});

test('the report reads well with no data yet, and shipwise report and status run', () => {
  const html = renderReport({
    repo: 'demo',
    runs: [],
    scores: [],
    rubric: [],
    generated: new Date(),
  });

  assert.match(html, /No runs in progress/);
  assert.match(html, /No retros yet/);
  assert.doesNotMatch(html, /<svg/);

  const dir = tempRepo();
  shipwise(dir, ['init']);
  const report = shipwise(dir, ['report', '--no-open']);

  assert.equal(report.status, 0, report.stderr);
  assert.ok(fs.existsSync(path.join(dir, 'shipwise', 'local', 'report.html')));
  assert.match(shipwise(dir, ['status']).stdout, /No runs in progress/);

  seed(dir);
  const status = shipwise(dir, ['status']);

  assert.match(status.stdout, /READY FOR YOU TO TEST/);
  assert.match(status.stdout, /review precision 71% · review recall 71%/);
});
