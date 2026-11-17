// @ts-check
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { appendLine, frontmatterValue, setFrontmatter, splitFrontmatter, withFrontmatter } from '../engine/frontmatter.js';
import { approve, newTask, requestChanges, taskPosition, taskWorkflowName } from '../engine/gates.js';
import { SgbError, insideDir, insideTasks, resolveTask, taskDir, taskNumber, taskRelFor } from '../engine/paths.js';
import { STALE_AFTER, acquireLock, lockPath, readLock } from '../engine/runlock.js';
import { listTasks, readTrail, taskCost } from '../engine/state.js';
import { addTaskNote, duplicateTasks, findTask, formatTasks, parseTasks, tidyTasks } from '../engine/tasks.js';
import { deleteWorkflow, endOutcomes, listWorkflows, loadWorkflow, saveWorkflow, stepOutcomes, validateWorkflow } from '../engine/workflow.js';
import { PKG, USER, makeRepo, tasksMd } from './helpers.js';

/**
 * Add a task with sgb new, and optionally a run state for it.
 * @param {string} root @param {object} [state] @param {string} [workflow]
 */
function mkTask(root, state, workflow) {
  const { number } = newTask(root, USER, { title: 'demo', workflow });
  const t = resolveTask(root, taskDir(root, String(number), USER));
  if (state) {
    fs.mkdirSync(t.abs, { recursive: true });
    fs.writeFileSync(path.join(t.abs, 'state.json'), JSON.stringify(state));
  }
  return t;
}

/** @param {string} file */
const read = (file) => fs.readFileSync(file, 'utf8');

const DEFAULT = JSON.parse(fs.readFileSync(path.join(PKG, 'templates', 'workflows', 'default.json'), 'utf8'));

/** A small valid workflow. @returns {any} */
const small = () => ({
  start: 'go',
  nodes: [
    { id: 'go', type: 'skill', prompt: 'do it' },
    { id: 'check', type: 'command', run: 'true' },
    { id: 'ok', type: 'gate', message: 'check it' },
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

test('paths: task numbers and run folders are validated; writes only inside tasks/ and workflows/, symlinks included', () => {
  const root = makeRepo();
  for (const ref of ['3', 'task-3', 'Task 3', '#3', 'TASK3']) assert.equal(taskNumber(ref), 3, ref);
  for (const ref of ['x', '3a', '../3', '']) assert.throws(() => taskNumber(ref), /give a task number/, ref);
  assert.throws(() => taskNumber('0'), /Task 0 is the sample/);
  assert.equal(taskDir(root, '7', USER), `sgb-orchestrator/tasks/${USER}/runs/task-7`);
  assert.throws(() => taskDir(root, 'sgb-orchestrator/config.json'), /not a task run folder/);
  for (const [u, t] of [['..', 'task-1'], ['u/v', 'task-1'], ['u', '..'], ['u', 'archive'], ['u', 'task-0'], ['u', 'task-1/..']]) assert.throws(() => taskRelFor(u, t), SgbError);
  assert.throws(() => insideTasks(root, 'README.md'), /outside sgb-orchestrator\/tasks/);
  assert.throws(() => insideTasks(root, 'sgb-orchestrator/tasks/../config.json'), /outside/);
  assert.throws(() => insideDir(root, 'workflows', 'sgb-orchestrator/config.json'), /outside sgb-orchestrator\/workflows/);
  // a symlinked run folder can't be written through
  const t = mkTask(root);
  const victim = fs.mkdtempSync(path.join(os.tmpdir(), 'sgb-victim-'));
  fs.mkdirSync(path.dirname(t.abs), { recursive: true });
  fs.symlinkSync(victim, t.abs);
  fs.writeFileSync(path.join(victim, 'state.json'), JSON.stringify({ workflow: 'default', node: 'human_review', waiting_kind: 'gate' }));
  assert.throws(() => approve(t), /symlink/);
  assert.deepEqual(fs.readdirSync(victim), ['state.json']);
  // and neither is a symlinked tasks.md
  const outside = path.join(root, 'victim.md');
  fs.writeFileSync(outside, '## Task 9: x\n');
  fs.rmSync(tasksMd(root));
  fs.symlinkSync(outside, tasksMd(root));
  assert.throws(() => addTaskNote(root, USER, 9, 'hi'), /symlink/);
  assert.equal(read(outside), '## Task 9: x\n');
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
  assert.match(errs((w) => { w.edges[0].on = 'approved'; }), /"approved" isn't one of its outcomes \(pass, fail\)/);
  assert.match(errs((w) => { w.edges.push({ from: 'go', to: 'end', on: 'pass' }); }), /two "pass" arrows/);
  assert.match(errs((w) => { delete w.edges[2].max; }), /loop through .* has no limit/);
  assert.match(errs((w) => { w.nodes[2].file = '../../etc/passwd'; }), /inside the task's run folder/);
  assert.match(errs((w) => { w.nodes[1].run = ' '; }), /give the command/);
  assert.match(errs((w) => { w.nodes[0] = { id: 'go', type: 'skill' }; }), /pick a skill or write a prompt/);
  assert.match(errs((w) => { w.nodes.push({ id: 'go', type: 'end' }); }), /two steps have the id "go"/);
  assert.match(errs((w) => { w.edges.push({ from: 'go', to: 'ghost', on: 'fail' }); }), /missing step "ghost"/);
  assert.match(errs((w) => { w.nodes.push({ id: 'lonely', type: 'skill', prompt: 'x' }); }), /lonely has no arrows out/);
  // a loop through a gate is bounded by the person at the gate
  assert.equal(errs(() => {}), '');
  // decisions: steps decide and depend on named ones only
  assert.match(errs((w) => { w.nodes[0].when = 'risky'; }), /runs when "risky", which isn't one of the workflow's decisions/);
  assert.match(errs((w) => { w.decisions = { risky: 'x' }; w.nodes[2].decides = ['risky']; }), /only Skill and Command steps can make decisions/);
  assert.match(errs((w) => { w.decisions = { risky: '' }; }), /decision "risky": say when it applies/);
  assert.match(errs((w) => { w.decisions = { 'Not OK': 'x' }; }), /names use lowercase letters/);
  assert.match(errs((w) => { w.decisions = { risky: 'x' }; w.nodes[3].when = 'risky'; }), /End step can't depend on a decision/);
  const dw = small();
  dw.decisions = { risky: 'touches payments' };
  dw.nodes[2].when = 'risky';
  assert.deepEqual(validateWorkflow(dw).errors, []);
  assert.match(validateWorkflow(dw).warnings.join(), /no step decides "risky"/);
  dw.nodes[0].decides = ['risky'];
  assert.deepEqual(validateWorkflow(dw), { errors: [], warnings: [] });
  // outcomes: a step's own, a command's exit codes, a gate's choices, skipped for a conditional step
  const oc = small();
  oc.decisions = { risky: 'x' };
  oc.nodes[0].decides = ['risky'];
  oc.nodes[0].outcomes = { large: 'needs a plan first' };
  Object.assign(oc.nodes[1], { exits: { 2: 'flaky' }, timeout: 60, retries: 2, decides: ['risky'], sendOutput: true });
  Object.assign(oc.nodes[2], { choices: { ship: 'Ship it' }, when: 'risky' });
  oc.edges.push({ from: 'go', to: 'ok', on: 'large' }, { from: 'check', to: 'check', on: 'flaky', max: 1 },
    { from: 'ok', to: 'end', on: 'ship' }, { from: 'ok', to: 'go', on: 'skipped', max: 1 });
  assert.deepEqual(validateWorkflow(oc), { errors: [], warnings: [] });
  assert.deepEqual(stepOutcomes(oc.nodes[1]), ['pass', 'fail', 'flaky']);
  assert.deepEqual(stepOutcomes(oc.nodes[2]), ['approved', 'changes', 'ship', 'skipped']);
  assert.match(errs((w) => { w.nodes[0].outcomes = { pass: 'x' }; }), /outcome "pass" is a built-in outcome/);
  assert.match(errs((w) => { w.nodes[2].choices = { 'Ship It': 'x' }; }), /choice "Ship It": names use lowercase/);
  assert.match(errs((w) => { w.nodes[1].exits = { 300: 'x' }; }), /"300" isn't an exit code/);
  assert.match(errs((w) => { w.nodes[1].timeout = 0; }), /timeout is a whole number of seconds/);
  assert.match(errs((w) => { w.nodes[2].retries = 1; }), /only Skill, Command and Parallel steps retry/);
  assert.match(errs((w) => { w.inputs = { 'bad-name': 'x' }; }), /input "bad-name": names use letters/);
  // parallel: fresh Skill steps and Commands, which need no arrows of their own
  const par = small();
  par.nodes.push({ id: 'both', type: 'parallel', steps: ['r1', 'lint'] }, { id: 'r1', type: 'skill', prompt: 'review', readOnly: true }, { id: 'lint', type: 'command', run: 'true' });
  par.edges[1] = { from: 'check', to: 'both', on: 'pass' };
  par.edges.push({ from: 'both', to: 'ok', on: 'pass' }, { from: 'both', to: 'go', on: 'fail', max: 1 });
  assert.deepEqual(validateWorkflow(par), { errors: [], warnings: [] });
  par.nodes[5] = { id: 'r1', type: 'skill', prompt: 'review' };
  assert.match(validateWorkflow(par).errors.join(), /runs r1, a builder step; steps run in parallel must start fresh/);
  par.nodes[4].steps = ['ok'];
  assert.match(validateWorkflow(par).errors.join(), /only Skill and Command steps run in parallel/);
  // workflow steps: another workflow, finishing with its End outcomes
  const wroot = makeRepo();
  const child = small();
  child.nodes.push({ id: 'gave-up', type: 'end', outcome: 'abandoned' });
  child.edges.push({ from: 'ok', to: 'gave-up', on: 'changes' });
  child.edges = child.edges.filter((/** @type {any} */ e) => !(e.from === 'ok' && e.on === 'changes' && e.to === 'go'));
  saveWorkflow(wroot, 'review-loop', child);
  const parent = small();
  parent.name = 'outer';
  parent.nodes[0] = { id: 'go', type: 'workflow', workflow: 'review-loop' };
  parent.edges.push({ from: 'go', to: 'end', on: 'abandoned' });
  assert.deepEqual(validateWorkflow(parent, { root: wroot }), { errors: [], warnings: [] });
  assert.deepEqual(stepOutcomes(parent.nodes[0], { 'review-loop': endOutcomes(child) }), ['pass', 'fail', 'abandoned']);
  parent.nodes[0].workflow = 'outer';
  assert.match(validateWorkflow(parent, { root: wroot }).errors.join(), /a workflow can't run itself/);
  parent.nodes[0].workflow = 'nope';
  assert.match(validateWorkflow(parent, { root: wroot }).errors.join(), /"abandoned" isn't one of its outcomes/);
  // skills: names, patterns and paths inside the repo
  assert.match(errs((w) => { w.nodes[0].skills = ['../outside/x.md']; }), /must be a path inside the repo/);
  const sk = small();
  sk.nodes[0].skills = ['review-*', 'build', 'docs/review/', 'nope-*'];
  const warn = validateWorkflow(sk, { skills: ['build', 'review-core'], root: makeRepo() }).warnings.join('\n');
  assert.match(warn, /"docs\/review\/" doesn't exist/);
  assert.match(warn, /skill "nope-\*" isn't in/);
  assert.doesNotMatch(warn, /review-\*|"build"/);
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
  assert.ok(d.layout.triage, 'the built-in default has a layout');
  assert.equal(d.workflow.start, 'triage', 'the default starts at Triage: starting the run is the go-ahead');
  assert.ok(d.workflow.nodes.every((/** @type {any} */ n) => !n.skills?.includes('commit')), 'the default never commits');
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

test('tasks file: parse and format round-trip; headings with and without numbers', () => {
  const text = '# Tasks\n\n<!-- note -->\n\n## Task 3: Three\n- [ ] a\n### Phase 1\n- [x] b\n\n## Task: new one\n\n## Task 1 - one\n## Tasks summary\n';
  const list = parseTasks(text);
  assert.equal(list.preamble, '# Tasks\n\n<!-- note -->');
  assert.deepEqual(list.sections.map((s) => [s.number, s.title]), [[3, 'Three'], [null, 'new one'], [1, 'one']]);
  assert.match(list.sections[2].text, /## Tasks summary$/, '"## Tasks" is not a task heading');
  assert.equal(formatTasks(list), '# Tasks\n\n<!-- note -->\n\n## Task 3: Three\n- [ ] a\n### Phase 1\n- [x] b\n\n## Task: new one\n\n## Task 1 - one\n## Tasks summary\n');
});

test('tasks: sgb new adds at the top, newest first, with the next number and an optional workflow', () => {
  const root = makeRepo();
  saveWorkflow(root, 'quick', small());
  assert.equal(newTask(root, USER, { title: 'first' }).number, 1);
  const r = newTask(root, USER, { title: 'second', workflow: 'quick' });
  assert.equal(r.number, 2);
  assert.match(r.lines.join('\n'), /Added Task 2 to sgb-orchestrator\/tasks\/test-user\/tasks\.md/);
  assert.equal(read(tasksMd(root)), '# Tasks\n\n## Task 2: second\n\nWorkflow: quick\n\n- [ ]\n\n## Task 1: first\n\n- [ ]\n');
  const t2 = resolveTask(root, taskDir(root, '2', USER));
  assert.equal(taskWorkflowName(t2), 'quick');
  assert.equal(taskWorkflowName(resolveTask(root, taskDir(root, '1', USER))), 'default');
  assert.throws(() => newTask(root, USER, { workflow: 'nope' }), /no workflow "nope"/);
  assert.doesNotMatch(read(tasksMd(root)), /^---|qa:/m, 'no frontmatter in tasks.md');
});

test('tasks: past the newest 3, tasks move to the top of the archive, which rolls over when full', () => {
  const root = makeRepo();
  const cfg = path.join(root, 'sgb-orchestrator', 'config.json');
  fs.writeFileSync(cfg, JSON.stringify({ ...JSON.parse(read(cfg)), tasks: { keep: 3, archive_size: 2 } }));
  for (const title of ['one', 'two', 'three']) newTask(root, USER, { title });
  const archive = (/** @type {number} */ n) => path.join(root, `sgb-orchestrator/tasks/${USER}/archive/${n}-archive.md`);
  assert.ok(!fs.existsSync(archive(1)));
  assert.deepEqual(newTask(root, USER, { title: 'four' }).lines.at(-1), 'Archived: Task 1');
  assert.deepEqual(parseTasks(read(tasksMd(root))).sections.map((s) => s.number), [4, 3, 2]);
  assert.deepEqual(parseTasks(read(archive(1))).sections.map((s) => s.number), [1]);
  assert.match(read(archive(1)), /^# Tasks archive 1\n/);

  // typed straight into tasks.md: two new tasks at the top, one without a number
  fs.writeFileSync(tasksMd(root), read(tasksMd(root)).replace('## Task 4', '## Task: six\n- [ ] typed\n\n## Task 5: five\n\n## Task 4'));
  assert.deepEqual(tidyTasks(root, USER), { numbered: [6], archived: [2, 3], fromNext: null });
  assert.deepEqual(parseTasks(read(tasksMd(root))).sections.map((s) => [s.number, s.title]), [[6, 'six'], [5, 'five'], [4, 'four']]);
  // archive 1 was full after Task 2, so Task 3 starts archive 2; both read newest first
  assert.deepEqual(parseTasks(read(archive(1))).sections.map((s) => s.number), [2, 1]);
  assert.deepEqual(parseTasks(read(archive(2))).sections.map((s) => s.number), [3]);
  assert.deepEqual(tidyTasks(root, USER), { numbered: [], archived: [], fromNext: null });
  assert.equal(newTask(root, USER).number, 7, 'numbers continue past archived tasks');
  // "## Next": its checkboxes become the newest task (titled by its first item), and it's left with a bare checkbox;
  // "## task-N" headings count too; Task 0, the template's sample, is never renumbered
  fs.writeFileSync(tasksMd(root), `${read(tasksMd(root)).replace('## Task 7', '## Next\n\n- [ ] Rate-limit login\n- [ ] Friendly error\n\n## task-8\n- [ ] dashed\n\n## Task 7')}\n## Task 0: Sample\n`);
  assert.deepEqual(tidyTasks(root, USER), { numbered: [9], archived: [0, 5, 6], fromNext: 9 });
  assert.match(read(tasksMd(root)), /\n## Next\n\n- \[ \]\n\n## Task 9: Rate-limit login\n\n- \[ \] Rate-limit login\n- \[ \] Friendly error\n\n## task-8\n- \[ \] dashed\n\n## Task 7/);
  assert.equal(findTask(root, USER, 8)?.title, '');
  assert.equal(findTask(root, USER, 0)?.archived, true, 'the sample archives like any task');
  // numbers you give yourself are kept, and unnumbered tasks continue after the highest
  fs.writeFileSync(tasksMd(root), read(tasksMd(root)).replace('## Task 9', '## Task 12: twelve\n\n## Task: next\n\n## Task 9'));
  assert.deepEqual(tidyTasks(root, USER).numbered, [13]);
  assert.deepEqual(parseTasks(read(tasksMd(root))).sections.map((s) => s.number), [12, 13, 9]);
  assert.deepEqual(duplicateTasks(root, USER), []);
  // a number used twice (here, one that's already in the archive) is reported with both places
  fs.writeFileSync(tasksMd(root), read(tasksMd(root)).replace('## Task 12', '## Task 2: again\n\n## Task 12'));
  assert.deepEqual(duplicateTasks(root, USER), [{ number: 2, files: ['sgb-orchestrator/tasks/test-user/tasks.md', 'sgb-orchestrator/tasks/test-user/archive/1-archive.md'] }]);
  fs.writeFileSync(tasksMd(root), read(tasksMd(root)).replace('## Task 2: again\n\n', ''));

  // an archived task is still found, and notes still land under it
  assert.equal(findTask(root, USER, 2)?.archived, true);
  addTaskNote(root, USER, 2, 'from a gate');
  assert.match(/** @type {any} */ (findTask(root, USER, 2)).text, /- \[ \] from a gate$/);
});

test('tasks: notes go at the end of the task, replacing an empty placeholder checkbox', () => {
  const root = makeRepo();
  newTask(root, USER, { title: 'a' });
  newTask(root, USER, { title: 'b' });
  addTaskNote(root, USER, 1, 'first note');
  addTaskNote(root, USER, 1, 'second note');
  assert.equal(read(tasksMd(root)), '# Tasks\n\n## Task 2: b\n\n- [ ]\n\n## Task 1: a\n\n- [ ] first note\n- [ ] second note\n');
  assert.throws(() => addTaskNote(root, USER, 9, 'x'), /Task 9 isn't in/);
});

test('gates: approve and request changes where a run waits; decisions stay out of markdown', () => {
  const root = makeRepo();
  const decision = (/** @type {import('../engine/paths.js').Task} */ t) => JSON.parse(read(path.join(t.abs, 'raw/decision.json')));
  // before the first run, a task is at Triage, which doesn't wait on anyone
  const t = mkTask(root);
  assert.equal(taskPosition(t).nodeId, 'triage');
  assert.equal(taskPosition(t).waiting, null);
  assert.throws(() => approve(t), /Task 1 isn't waiting on you/);

  // your review has a changes arrow: the note becomes a checkbox under the task
  const q = mkTask(root, { workflow: 'default', node: 'human_review', waiting_on: 'review', waiting_kind: 'gate' });
  assert.equal(taskPosition(q).canChange, true);
  assert.throws(() => requestChanges(q, ''), /give a note/);
  assert.match(requestChanges(q, 'Save stays enabled').lines[0], /Changes requested at Your review; the note is a task under Task 2/);
  assert.deepEqual([decision(q).node, decision(q).outcome, decision(q).note], ['human_review', 'changes', 'Save stays enabled']);
  assert.match(/** @type {any} */ (findTask(root, USER, 2)).text, /- \[ \] Save stays enabled$/);
  assert.equal(taskPosition(q).waiting, null, 'decided; the engine takes it from here');
  assert.throws(() => approve(q), /isn't waiting/);
  assert.doesNotMatch(read(tasksMd(root)), /qa:|changes_requested/);

  // a gate without a changes arrow takes approval only
  saveWorkflow(root, 'quick', { ...small(), edges: small().edges.filter((/** @type {any} */ e) => e.on !== 'changes') });
  const o = mkTask(root, { workflow: 'quick', node: 'ok', waiting_on: 'check it', waiting_kind: 'gate' });
  assert.throws(() => requestChanges(o, 'x'), /only takes approval/);
  assert.deepEqual(approve(o).lines, ['Task 3, ok: approved.']);
  assert.equal(decision(o).outcome, 'approved');

  // stuck after an outcome with no arrow
  const s = mkTask(root, { workflow: 'default', node: 'build', waiting_on: 'blocked', waiting_kind: 'stuck', waiting_outcome: 'fail' });
  assert.equal(taskPosition(s).waiting, 'stuck');
  requestChanges(s, 'try the other API');
  assert.deepEqual([decision(s).node, decision(s).outcome], ['build', 'retry']);
  assert.match(/** @type {any} */ (findTask(root, USER, 4)).text, /- \[ \] try the other API$/);
  fs.rmSync(path.join(s.abs, 'raw/decision.json'));
  approve(s);
  assert.equal(decision(s).outcome, 'pass');
});

test('run lock: one holder; dead pids and silent heartbeats are stale', () => {
  const root = makeRepo();
  const t = mkTask(root);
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
  const t = mkTask(root, { workflow: 'default', node: 'human_review', waiting_on: 'review', waiting_kind: 'gate' });
  newTask(root, USER, { title: 'not started' });
  fs.mkdirSync(path.join(t.abs, 'raw'));
  fs.writeFileSync(path.join(t.abs, 'raw', '20260101-120000-1-2-plan.json'), JSON.stringify({ total_cost_usd: 0.105 }));
  fs.writeFileSync(path.join(t.abs, 'raw', '20260101-120100-1-3-build.json'), JSON.stringify({ total_cost_usd: 0.2 }));
  assert.equal(taskCost(t.abs), 0.31);
  const rows = listTasks(root, { user: USER });
  assert.deepEqual(rows.map((r) => [r.task, r.title, r.workflow, r.stage, r.waiting_kind]), [
    ['task-2', 'not started', 'default', 'not started', null],
    ['task-1', 'demo', 'default', 'human_review', 'gate'],
  ]);
  fs.writeFileSync(path.join(t.abs, 'factory.log'), [
    '2026-01-01 12:00:00 run: workflow default at plan',
    '2026-01-01 12:00:02 step: Plan',
    'claude stderr line',
    '2026-01-01 12:00:03 -> build',
    '2026-01-01 12:05:00 run: workflow default at build',
    '2026-01-01 12:05:01 -> review',
  ].join('\n'));
  const trail = readTrail(t.abs);
  assert.deepEqual(trail.visited, ['plan', 'build', 'review']);
  assert.deepEqual(trail.taken, ['plan->build', 'build->review']);
  assert.equal(trail.log.length, 6);
});

test('init: creates the user folder from templates/tasks/Username and copies starter skills, keeping existing ones', async () => {
  const { sgb } = await import('./helpers.js');
  const root = makeRepo({ bare: true });
  let r = sgb(root, ['init', '--docker']);
  assert.equal(r.status, 0, r.stderr);
  for (const f of ['README.md', 'tasks.md', 'specs/README.md']) {
    assert.equal(read(path.join(root, `sgb-orchestrator/tasks/${USER}`, f)), read(path.join(PKG, 'templates/tasks/Username', f)), `${f} comes from templates/tasks/Username`);
  }
  const fresh = parseTasks(read(tasksMd(root)));
  assert.deepEqual(fresh.sections.map((t) => t.number), [0], 'a new tasks.md has only the Task 0 sample');
  assert.deepEqual(fresh.next, { title: '', body: '- [ ]' }, 'and a "## Next" with only a bare checkbox');
  assert.deepEqual(tidyTasks(root, USER), { numbered: [], archived: [], fromNext: null }, 'which never becomes a task on its own');
  assert.deepEqual(parseTasks(read(tasksMd(root))).sections.map((t) => t.number), [0]);
  assert.match(read(path.join(root, '.gitignore')), /^sgb-orchestrator\/tasks\/\*\/runs\/\*\/raw\/$/m);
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
  const skillsUsed = new Set(DEFAULT.nodes.flatMap((/** @type {any} */ n) => n.skills ?? []));
  for (const s of [...skillsUsed, 'commit']) assert.ok(starters.includes(s), s);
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
