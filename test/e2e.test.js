// @ts-check
/**
 * End to end: a workflow made through the dashboard API, a real `sgb run` with the fake claude,
 * and every decision made through the API while the run waits live at gates and stuck steps.
 */
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, before, test } from 'node:test';
import { startServer } from '../dashboard/server.js';
import { FAKE_BIN, PKG, USER, git, makeRepo, sgb, signIn, taskPath, tasksMd, until } from './helpers.js';

/** @type {string} */ let root;
/** @type {Awaited<ReturnType<typeof startServer>>} */ let d;
/** @type {Awaited<ReturnType<typeof signIn>>} */ let c;
/** @type {import('node:child_process').ChildProcess | null} */ let run = null;
const ctl = fs.mkdtempSync(path.join(os.tmpdir(), 'sgb-fake-'));

before(async () => {
  root = makeRepo();
  d = await startServer({ root, user: USER, port: 0 });
  c = await signIn(d);
});

after(async () => {
  if (run && run.exitCode === null) run.kill('SIGTERM');
  await d?.close();
});

const LEAN = {
  description: 'triage, build, fresh review with fixes, tests with a fix loop, review only when flagged',
  start: 'triage',
  decisions: {
    architecture_review: 'The change adds a module or changes boundaries.',
    human_review: 'A person should check it before it counts as done.',
  },
  nodes: [
    { id: 'triage', type: 'skill', title: 'Triage', skills: ['triage'], session: 'fresh', readOnly: true, decides: ['architecture_review', 'human_review'] },
    { id: 'build', type: 'skill', title: 'Build', session: 'builder', skills: ['build'], prompt: 'Implement every unchecked item in {task}.' },
    { id: 'review', type: 'skill', title: 'Review', skills: ['review-*'], session: 'fresh', readOnly: true, changes: true },
    { id: 'fix', type: 'skill', title: 'Fix', session: 'builder', prompt: 'Fix each problem in the feedback.' },
    { id: 'tests', type: 'command', title: 'Tests', run: 'test -f {run}/pass-marker' },
    { id: 'fix_tests', type: 'command', title: 'Fix tests', run: 'touch {run}/pass-marker' },
    { id: 'architecture', type: 'skill', title: 'Architecture', when: 'architecture_review', skills: ['review-architecture'], session: 'fresh', readOnly: true, changes: true },
    { id: 'human', type: 'gate', title: 'Your review', when: 'human_review', message: 'Check {task}. Notes: {feedback}' },
    { id: 'result', type: 'skill', title: 'Result', session: 'builder', prompt: 'Right under the "## Task" heading of {task} in {tasks}, add a line starting "Result: " that says what was done.' },
    { id: 'end', type: 'end', title: 'Done' },
  ],
  edges: [
    { from: 'triage', to: 'build', on: 'pass' },
    { from: 'build', to: 'review', on: 'pass' },
    { from: 'review', to: 'tests', on: 'pass' },
    { from: 'review', to: 'fix', on: 'fail', max: 2 },
    { from: 'fix', to: 'review', on: 'pass' },
    { from: 'tests', to: 'architecture', on: 'pass' },
    { from: 'tests', to: 'fix_tests', on: 'fail', max: 2 },
    { from: 'fix_tests', to: 'tests', on: 'pass' },
    { from: 'architecture', to: 'human', on: 'pass' },
    { from: 'human', to: 'result', on: 'approved' },
    { from: 'human', to: 'build', on: 'changes' },
    { from: 'result', to: 'end', on: 'pass' },
  ],
};

const T = `/api/runs/${USER}/task-2`;
/** Wait until the live run (holding its lock) waits at `node`. @param {string} node @param {'gate' | 'stuck'} kind */
const waitAt = (node, kind) => until(async () => {
  const r = (await c.get(T)).data;
  return r.running && r.node === node && r.waiting === kind ? r : null;
}, 60000);
/** The prompts the fake claude got, in order. */
const prompts = () => fs.readFileSync(path.join(ctl, 'prompts.log'), 'utf8').split('=====\n').filter(Boolean);

test('a run of a custom workflow: decided by triage, feedback between steps, a person only where needed', { timeout: 120000 }, async () => {
  // the workflow, made and saved like the editor does; the skills it names exist
  for (const s of ['triage', 'build', 'review-core', 'review-data', 'review-architecture']) {
    fs.mkdirSync(path.join(root, '.claude/skills', s), { recursive: true });
    fs.writeFileSync(path.join(root, '.claude/skills', s, 'SKILL.md'), `---\nname: ${s}\n---\n`);
  }
  const saved = await c.post('/api/workflows/lean', { workflow: LEAN, layout: { triage: { x: 0, y: 0 } } });
  assert.equal(saved.status, 200, JSON.stringify(saved.data));
  assert.deepEqual(saved.data.check, { errors: [], warnings: [] });

  // two tasks; the newer one links a spec and asks for the lean workflow. It's typed straight
  // into tasks.md, without a number, and started with plain `sgb run` (the newest task)
  assert.equal(sgb(root, ['new', 'Gadgets']).status, 0);
  const specs = path.join(root, 'sgb-orchestrator', 'tasks', USER, 'specs');
  fs.mkdirSync(path.join(specs, 'widgets'), { recursive: true });
  fs.writeFileSync(path.join(specs, 'widgets', 'overview.md'), '# Widgets\n');
  const typed = '## Task: Widgets\n\nWorkflow: lean\nSpec: specs/widgets/overview.md\n\n- [ ] Add the widgets table\n- [ ] List widgets\n\n';
  fs.writeFileSync(tasksMd(root), fs.readFileSync(tasksMd(root), 'utf8').replace('## Task 1', `${typed}## Task 1`));
  git(root, ['add', '-A']);
  git(root, ['commit', '-q', '-m', 'tasks']);
  const head = git(root, ['rev-parse', 'HEAD']);

  fs.writeFileSync(path.join(ctl, 'flags.json'), JSON.stringify({ human_review: true })); // triage asks for a person, not architecture
  fs.writeFileSync(path.join(ctl, 'block-once'), ''); // the first Build reports blocked
  fs.writeFileSync(path.join(ctl, 'review-fail-once'), ''); // the first review finds a problem
  let out = '';
  run = spawn(process.execPath, [path.join(PKG, 'engine', 'sgb.js'), 'run'], {
    cwd: root,
    env: { ...process.env, PATH: `${FAKE_BIN}${path.delimiter}${process.env.PATH}`, FAKE_CLAUDE_DIR: ctl, SGB_GATE_POLL: '0.2' },
  });
  run.stdout?.on('data', (x) => (out += x));
  run.stderr?.on('data', (x) => (out += x));
  const exited = new Promise((res) => run?.once('close', res));

  // Build was blocked and has no fail arrow: it waits for a person; continue as passed
  let r = await waitAt('build', 'stuck');
  assert.ok(r.running, 'the run holds its lock while it waits');
  assert.equal(r.title, 'Widgets');
  assert.match(r.reason, /Build ended "fail"/);
  assert.deepEqual(r.flags, { human_review: true });
  assert.equal((await c.post(`${T}/approve`)).status, 200);

  // review fails → fix (with the review's feedback) → review passes → tests fail → fix → pass →
  // architecture skipped (not decided) → your review, because triage flagged it
  r = await waitAt('human', 'gate');
  assert.ok(r.taken.includes('review->fix') && r.taken.includes('fix_tests->tests'), r.taken.join());
  assert.deepEqual(r.skipped, ['architecture']);
  assert.equal(r.canChange, true);
  assert.match(r.reason, /^Check Task 2 in \S+tasks\.md\. Notes: /);

  let p = prompts();
  const [triage, , review, fix] = p;
  assert.match(triage, /Use these skills: triage\./);
  assert.match(triage, /^You are starting fresh/);
  assert.match(triage, /Decide each of these[\s\S]*- architecture_review: The change adds a module/);
  assert.match(triage, new RegExp(`specs it links: sgb-orchestrator/tasks/${USER}/specs/widgets/overview\\.md`));
  assert.match(p[1], /Feedback from the previous step \(Triage\):\nfake triage: add the table/, 'build gets triage\'s feedback');
  assert.match(review, /Use these skills: review-architecture, review-core, review-data\./, 'review-* expands to the skills in .claude/skills/');
  assert.match(review, new RegExp(`The changes to work from: \`git diff ${head} -- \\. ':\\(exclude\\)sgb-orchestrator/tasks'\``));
  assert.match(fix, /Feedback from the previous step \(Review\):\nsrc\/feature\.js:1 the export name says nothing/);

  // request changes at your review: the note becomes a checkbox and Build's feedback
  assert.equal((await c.post(`${T}/changes`, { note: 'Save stays enabled' })).status, 200);
  await until(async () => (await c.get(T)).data.taken.includes('human->build'), 30000);
  r = await waitAt('human', 'gate');
  p = prompts();
  assert.match(p.findLast((x) => /Implement every unchecked item/.test(x)) ?? '', /Feedback from the previous step \(a person, at Your review\):\nSave stays enabled/);

  // approve → Result line → End, which removes the run folder
  assert.equal((await c.post(`${T}/approve`)).status, 200);
  const code = await exited;
  assert.equal(code, 0, out);
  assert.match(out, /Numbered: Task 2/);
  assert.match(out, /Running Task 2: Widgets/);
  assert.match(out, /skip: architecture/);
  assert.match(out, /Removed the run folder/);
  assert.ok(!fs.existsSync(taskPath(root, 2)), 'the finished run folder is gone');

  const tasks = fs.readFileSync(tasksMd(root), 'utf8');
  assert.match(tasks, /## Task 2: Widgets\nResult: fake: built the widgets table and list, because the task asked for them\.\n\nWorkflow: lean\nSpec: specs\/widgets\/overview\.md\n\n- \[x\] Add the widgets table\n- \[x\] List widgets\n- \[x\] Save stays enabled\n\n## Task 1: Gadgets\n\n- \[ \]\n$/, tasks);
  assert.equal(git(root, ['rev-parse', 'HEAD']), head, 'nothing was committed: no workflow step commits');

  r = (await c.get(T)).data;
  assert.equal(r.done, true);
  assert.match(r.result, /^fake: built the widgets table/);
  assert.ok(!r.running);
  const list = (await c.get('/api/runs')).data.runs;
  assert.deepEqual(list.map((/** @type {any} */ x) => [x.task, x.stage, x.done]), [['task-2', 'done', true], ['task-1', 'not started', false]]);
});
