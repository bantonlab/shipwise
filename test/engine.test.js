// @ts-check
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { appendLine, frontmatterValue, setFrontmatter, splitFrontmatter, withFrontmatter } from '../engine/frontmatter.js';
import { approve, newTask, requestChanges, taskPosition } from '../engine/gates.js';
import { SgbError, insideDir, insideTasks, resolveTask, taskDir, taskRelFor } from '../engine/paths.js';
import { STALE_AFTER, acquireLock, lockPath, readLock } from '../engine/runlock.js';
import { listTasks, readTrail, taskCost } from '../engine/state.js';
import { deleteWorkflow, listWorkflows, loadWorkflow, saveWorkflow, taskWorkflowName, validateWorkflow } from '../engine/workflow.js';
import { PKG, USER, makeRepo } from './helpers.js';

/** @param {string} root @param {string} name @param {object} [state] @param {string} [workflow] */
function mkTask(root, name, state, workflow) {
  newTask(root, name, USER, workflow);
  const t = resolveTask(root, path.join('sgb-orchestrator', 'tasks', USER, name), name);
  if (state) fs.writeFileSync(path.join(t.abs, 'state.json'), JSON.stringify(state));
  return t;
}

const DEFAULT = JSON.parse(fs.readFileSync(path.join(PKG, 'templates', 'workflows', 'default.json'), 'utf8'));

/** A small valid workflow. @returns {any} */
const small = () => ({
  start: 'go',
  nodes: [
    { id: 'go', type: 'skill', prompt: 'do it' },
    { id: 'check', type: 'command', run: 'true' },
    { id: 'ok', type: 'gate', file: 'spec.md', key: 'status', approve: 'approved', changes: 'changes_requested' },
    { id: 'end', type: 'end' },
  ],
  edges: [
    { from: 'go', to: 'check', on: 'pass' },
    { from: 'check', to: 'ok', on: 'pass' },
    { from: 'check', to: 'go', on: 'fail', max: 2 },
    { from: 'ok', to: 'end', on: 'approved' },
    { from: 'ok', to: 'go', on: 'changes' },
  ],
});

test('frontmatter: read, set, add a block, append', () => {
  assert.equal(frontmatterValue('---\nstatus: draft\nqa: pending\n---\n# x', 'qa'), 'pending');
  assert.equal(frontmatterValue('# no block', 'status'), undefined);
  assert.equal(withFrontmatter('---\nstatus: draft\n---\nbody', 'status', 'approved'), '---\nstatus: approved\n---\nbody');
  assert.equal(withFrontmatter('body', 'status', 'x'), '---\nstatus: x\n---\n\nbody');
  assert.deepEqual(splitFrontmatter('---\na: 1\nb: two: three\n---\n\nhello').data, { a: '1', b: 'two: three' });
  const f = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'sgb-fm-')), 'x.md');
  fs.writeFileSync(f, 'no newline');
  appendLine(f, '- [ ] task');
  assert.equal(fs.readFileSync(f, 'utf8'), 'no newline\n- [ ] task\n');
  setFrontmatter(f, 'qa', 'signed-off');
  assert.match(fs.readFileSync(f, 'utf8'), /^---\nqa: signed-off\n---\n\nno newline/);
});

test('paths: names are validated; writes only inside tasks/ and workflows/, symlinks included', () => {
  const root = makeRepo();
  assert.throws(() => taskDir(root, 'Bad_Name'), /lowercase letters/);
  assert.throws(() => taskDir(root, 'archive'), /reserved/);
  for (const [u, t] of [['..', 'x'], ['u/v', 'x'], ['u', '..'], ['u', 'skills']]) assert.throws(() => taskRelFor(u, t), SgbError);
  assert.throws(() => insideTasks(root, 'README.md'), /outside sgb-orchestrator\/tasks/);
  assert.throws(() => insideTasks(root, 'sgb-orchestrator/tasks/../config.json'), /outside/);
  assert.throws(() => insideDir(root, 'workflows', 'sgb-orchestrator/config.json'), /outside sgb-orchestrator\/workflows/);
  const t = mkTask(root, 'demo');
  const outside = path.join(root, 'victim.md');
  fs.writeFileSync(outside, '---\nstatus: draft\n---\n');
  fs.rmSync(path.join(t.abs, 'spec.md'));
  fs.symlinkSync(outside, path.join(t.abs, 'spec.md'));
  assert.throws(() => approve(t), /symlink/);
  assert.equal(fs.readFileSync(outside, 'utf8'), '---\nstatus: draft\n---\n');
  const elsewhere = fs.mkdtempSync(path.join(os.tmpdir(), 'sgb-elsewhere-'));
  fs.symlinkSync(elsewhere, path.join(root, 'sgb-orchestrator', 'workflows'));
  assert.throws(() => saveWorkflow(root, 'x', small()), /symlink/);
  assert.deepEqual(fs.readdirSync(elsewhere), []);
});

test('workflow: the default is valid and matches every step the engine knows', () => {
  assert.deepEqual(validateWorkflow(DEFAULT).errors, []);
  const engine = fs.readFileSync(path.join(PKG, 'engine', 'factory.sh'), 'utf8');
  for (const type of new Set(DEFAULT.nodes.map((/** @type {any} */ n) => n.type))) {
    assert.ok(type === 'end' || type === 'gate' || engine.includes(`step_${type}()`), `engine runs ${type} steps`);
  }
  assert.deepEqual(validateWorkflow(small()), { errors: [], warnings: [] });
});

test('workflow: validation catches the mistakes the editor must block', () => {
  /** @param {(w: any) => void} edit */
  const errs = (edit) => {
    const w = small();
    edit(w);
    return validateWorkflow(w).errors.join('\n');
  };
  assert.match(errs((w) => { w.start = 'nope'; }), /choose a start step/);
  assert.match(errs((w) => { w.edges[0].on = 'approved'; }), /"approved" isn't an outcome of a skill step/);
  assert.match(errs((w) => { w.edges.push({ from: 'go', to: 'end', on: 'pass' }); }), /two "pass" arrows/);
  assert.match(errs((w) => { delete w.edges[2].max; }), /loop through .* has no limit/);
  assert.match(errs((w) => { w.nodes[2].file = '../../etc/passwd'; }), /inside the task folder/);
  assert.match(errs((w) => { delete w.nodes[2].key; }), /a gate needs a file/);
  assert.match(errs((w) => { w.nodes[1].run = ' '; }), /give the command/);
  assert.match(errs((w) => { w.nodes[0] = { id: 'go', type: 'skill' }; }), /pick a skill or write a prompt/);
  assert.match(errs((w) => { w.nodes.push({ id: 'go', type: 'end' }); }), /two steps have the id "go"/);
  assert.match(errs((w) => { w.edges.push({ from: 'go', to: 'ghost', on: 'fail' }); }), /missing step "ghost"/);
  assert.match(errs((w) => { w.nodes.push({ id: 'lonely', type: 'skill', prompt: 'x' }); }), /lonely has no arrows out/);
  // a loop through a gate is bounded by the person at the gate
  assert.equal(errs(() => {}), '');
  const w = small();
  w.nodes.push({ id: 'orphan', type: 'end' });
  assert.match(validateWorkflow(w).warnings.join(), /orphan can't be reached/);
  assert.match(validateWorkflow(small(), { skills: [] }).warnings.join(), /^$/);
  const s = small();
  s.nodes[0].skill = 'missing-skill';
  assert.match(validateWorkflow(s, { skills: ['plan'] }).warnings.join(), /skill "missing-skill" isn't in .claude\/skills/);
});

test('workflow: list, load (with the built-in default), save with layout, delete', () => {
  const root = makeRepo();
  assert.deepEqual(listWorkflows(root), ['default']);
  const d = loadWorkflow(root, 'default');
  assert.equal(d.builtin, true);
  assert.ok(d.layout.spec, 'the built-in default has a layout');
  saveWorkflow(root, 'quick', small(), { go: { x: 10.4, y: 20.6 }, ghost: { x: 1, y: 1 } });
  assert.deepEqual(listWorkflows(root), ['default', 'quick']);
  const q = loadWorkflow(root, 'quick');
  assert.equal(q.builtin, false);
  assert.equal(q.workflow.name, 'quick');
  assert.deepEqual(q.layout, { go: { x: 10, y: 21 } }, 'positions rounded, unknown steps dropped');
  assert.ok(fs.existsSync(path.join(root, 'sgb-orchestrator/workflows/quick.layout.json')));
  const bad = small();
  bad.start = '';
  assert.throws(() => saveWorkflow(root, 'quick', bad), /choose a start step/);
  assert.throws(() => saveWorkflow(root, '../x', small()), /workflow names/);
  assert.throws(() => loadWorkflow(root, 'nope'), /no workflow "nope"/);
  assert.throws(() => deleteWorkflow(root, 'default'), /can be edited but not deleted/);
  deleteWorkflow(root, 'quick');
  assert.deepEqual(listWorkflows(root), ['default']);
});

test('tasks: new --workflow records it in spec.md; unknown workflows are refused', () => {
  const root = makeRepo();
  saveWorkflow(root, 'quick', small());
  const t = mkTask(root, 'a', undefined, 'quick');
  assert.equal(taskWorkflowName(t.abs), 'quick');
  assert.equal(frontmatterValue(fs.readFileSync(path.join(t.abs, 'spec.md'), 'utf8'), 'workflow'), 'quick');
  assert.equal(taskWorkflowName(mkTask(root, 'b').abs), 'default');
  assert.throws(() => newTask(root, 'c', USER, 'nope'), /no workflow "nope"/);
  assert.throws(() => newTask(root, 'a', USER), /already exists/);
});

test('gates: approve and request changes where a run waits', () => {
  const root = makeRepo();
  // before the first run, a task waits at its start gate
  const t = mkTask(root, 'g');
  assert.equal(taskPosition(t).waiting, 'gate');
  assert.deepEqual(approve(t).lines, [`${t.rel}/spec.md: status: approved`]);
  assert.equal(taskPosition(t).waiting, null);
  assert.throws(() => approve(t), /isn't waiting on you/);
  // the spec gate takes approval only
  const t2 = mkTask(root, 'g2');
  assert.throws(() => requestChanges(t2, 'x'), /only takes approval/);
  assert.throws(() => requestChanges(t2, ''), /give a note/);

  // a gate with a changes value: the note becomes a task
  const q = mkTask(root, 'q', { workflow: 'default', node: 'qa', waiting_on: 'QA', waiting_kind: 'gate' });
  requestChanges(q, 'Save stays enabled');
  const tasks = fs.readFileSync(path.join(q.abs, 'tasks.md'), 'utf8');
  assert.match(tasks, /^qa: changes_requested$/m);
  assert.match(tasks, /- \[ \] Save stays enabled\n$/);

  // stuck after an outcome with no arrow: decisions go to runs/decision.json
  const s = mkTask(root, 's', { workflow: 'default', node: 'build', waiting_on: 'blocked', waiting_kind: 'stuck', waiting_outcome: 'fail' });
  assert.equal(taskPosition(s).waiting, 'stuck');
  approve(s);
  assert.equal(JSON.parse(fs.readFileSync(path.join(s.abs, 'runs/decision.json'), 'utf8')).outcome, 'pass');
  requestChanges(s, 'try the other API');
  assert.equal(JSON.parse(fs.readFileSync(path.join(s.abs, 'runs/decision.json'), 'utf8')).outcome, 'retry');
  assert.match(fs.readFileSync(path.join(s.abs, 'tasks.md'), 'utf8'), /- \[ \] try the other API\n$/);
});

test('run lock: one holder; dead pids and silent heartbeats are stale', () => {
  const root = makeRepo();
  const t = mkTask(root, 'l');
  const lock = acquireLock(t.abs, 'test');
  assert.equal(readLock(t.abs)?.by, 'test');
  assert.throws(() => acquireLock(t.abs, 'other'), /already running/);
  lock.release();
  assert.equal(readLock(t.abs), null);
  fs.mkdirSync(path.dirname(lockPath(t.abs)), { recursive: true });
  fs.writeFileSync(lockPath(t.abs), JSON.stringify({ pid: 2 ** 22 + 12345, by: 'ghost', started: '', host: os.hostname() }));
  assert.equal(readLock(t.abs), null, 'a dead pid on this host is stale');
  const now = Math.floor(Date.now() / 1000);
  fs.writeFileSync(lockPath(t.abs), JSON.stringify({ pid: 1, by: 'runner', started: '', host: 'elsewhere', heartbeat: now }));
  assert.equal(readLock(t.abs)?.by, 'runner');
  fs.writeFileSync(lockPath(t.abs), JSON.stringify({ pid: 1, by: 'runner', started: '', host: 'elsewhere', heartbeat: now - STALE_AFTER - 5 }));
  assert.equal(readLock(t.abs), null, 'an old heartbeat is stale');
});

test('state: costs, task listing with workflow and step, trail from factory.log', () => {
  const root = makeRepo();
  const t = mkTask(root, 'c', { workflow: 'default', node: 'qa', waiting_on: 'QA', waiting_kind: 'gate' });
  fs.mkdirSync(path.join(t.abs, 'runs'));
  fs.writeFileSync(path.join(t.abs, 'runs', '20260101-120000-1-2-plan.json'), JSON.stringify({ total_cost_usd: 0.105 }));
  fs.writeFileSync(path.join(t.abs, 'runs', '20260101-120100-1-3-build.json'), JSON.stringify({ total_cost_usd: 0.2 }));
  assert.equal(taskCost(t.abs), 0.31);
  const [row] = listTasks(root, { user: USER });
  assert.deepEqual([row.task, row.workflow, row.stage, row.waiting_kind], ['c', 'default', 'qa', 'gate']);
  fs.writeFileSync(path.join(t.abs, 'factory.log'), [
    '2026-01-01 12:00:00 run: workflow default at spec',
    '2026-01-01 12:00:01 -> plan',
    '2026-01-01 12:00:02 step: Plan',
    'claude stderr line',
    '2026-01-01 12:00:03 -> build',
    '2026-01-01 12:05:00 run: workflow default at build',
    '2026-01-01 12:05:01 -> review',
  ].join('\n'));
  const trail = readTrail(t.abs);
  assert.deepEqual(trail.visited, ['spec', 'plan', 'build', 'review']);
  assert.deepEqual(trail.taken, ['spec->plan', 'plan->build', 'build->review']);
  assert.equal(trail.log.length, 7);
});

test('init: creates the user folder from templates/tasks/Username and copies starter skills, keeping existing ones', async () => {
  const { sgb } = await import('./helpers.js');
  const root = makeRepo({ bare: true });
  let r = sgb(root, ['init', '--docker']);
  assert.equal(r.status, 0, r.stderr);
  assert.equal(fs.readFileSync(path.join(root, `sgb-orchestrator/tasks/${USER}/README.md`), 'utf8'), fs.readFileSync(path.join(PKG, 'templates/tasks/Username/README.md'), 'utf8'), 'the user folder comes from templates/tasks/Username');
  const plan = path.join(root, '.claude/skills/plan/SKILL.md');
  assert.equal(fs.readFileSync(plan, 'utf8'), fs.readFileSync(path.join(PKG, 'templates/skills/plan/SKILL.md'), 'utf8'));
  assert.match(r.stdout, /\.claude\/skills\/plan\/ \(starter\)/);
  const starters = fs.readdirSync(path.join(PKG, 'templates/skills')).filter((s) => fs.existsSync(path.join(PKG, 'templates/skills', s, 'SKILL.md')));
  for (const s of starters) {
    const text = fs.readFileSync(path.join(root, '.claude/skills', s, 'SKILL.md'), 'utf8');
    assert.match(text, new RegExp(`^---\nname: ${s}\ndescription: .+\n---\n`), `${s} has frontmatter naming it`);
    assert.ok(text.split('\n').length <= 25, `${s} stays short`);
  }
  // every skill the engine and the default workflow call ships as a starter
  for (const s of ['plan', 'retro', 'adjudicate', 'review-core']) assert.ok(starters.includes(s), s);
  fs.writeFileSync(plan, '---\nname: plan\n---\nours\n');
  r = sgb(root, ['init', '--docker']);
  assert.equal(r.status, 0, r.stderr);
  assert.equal(fs.readFileSync(plan, 'utf8'), '---\nname: plan\n---\nours\n', 'an existing skill is left alone');
});

test('user folder: git name made folder-safe, else "username"; SGB_USER wins', async () => {
  const { userSlug } = await import('../engine/paths.js');
  const { git } = await import('./helpers.js');
  const saved = process.env.SGB_USER;
  delete process.env.SGB_USER;
  try {
    const root = makeRepo();
    git(root, ['config', 'user.name', 'Steve G. Banton']);
    assert.equal(userSlug(root), 'steve-g.-banton');
    git(root, ['config', 'user.name', '***']);
    assert.equal(userSlug(root), 'username');
    process.env.SGB_USER = 'Alex';
    assert.equal(userSlug(root), 'alex');
  } finally {
    if (saved === undefined) delete process.env.SGB_USER;
    else process.env.SGB_USER = saved;
  }
});
