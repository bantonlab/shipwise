// @ts-check
/**
 * The workflow engine's building blocks, end to end with the fake claude and a real `sgb run`:
 * command outputs and decisions, custom outcomes, {out.*} and {input.*} placeholders, parallel
 * steps, retries, timeouts, a workflow inside a workflow, and a gate's own choices.
 */
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { saveWorkflow } from '../engine/workflow.js';
import { PKG, USER, git, makeRepo, sgb, taskPath, tasksMd, testEnv, until } from './helpers.js';

/** @type {import('../engine/workflow.js').Workflow} */
const POWER = {
  start: 'detect',
  inputs: { scope: 'all' },
  decisions: { data_review: 'Migrations changed.', fast: 'Run the quick extras.' },
  nodes: [
    { id: 'detect', type: 'command', title: 'Detect', decides: ['data_review'], sendOutput: true,
      run: 'echo files=2 >> "$SGB_OUTPUT"; echo data_review=true >> "$SGB_OUTPUT"; echo "scope is {input.scope}, task $SGB_TASK"' },
    { id: 'classify', type: 'skill', title: 'Classify', session: 'fresh', outcomes: { large: 'more than one file' },
      prompt: 'Classify it. Files: {out.detect.files}. Detect said: {out.detect}' },
    { id: 'reviews', type: 'parallel', title: 'Reviews', steps: ['rev_core', 'rev_data', 'lint'] },
    { id: 'rev_core', type: 'skill', title: 'Core review', readOnly: true, prompt: 'Review the code.' },
    { id: 'rev_data', type: 'skill', title: 'Data review', readOnly: true, changes: true, when: 'data_review', prompt: 'Review the data.' },
    { id: 'lint', type: 'command', title: 'Lint', retries: 1, run: 'test -f {run}/linted || { touch {run}/linted; exit 1; }' },
    { id: 'fix', type: 'skill', title: 'Fix', session: 'builder', prompt: 'Fix each problem in the feedback.' },
    { id: 'sub', type: 'workflow', title: 'Ship check', workflow: 'ship-check' },
    { id: 'notify', type: 'command', title: 'Notify', when: 'fast', run: 'echo notified {input.scope}' },
    { id: 'result', type: 'skill', title: 'Result', session: 'builder', prompt: 'Right under the "## Task" heading of {task} in {tasks}, write a line starting "Result: ".' },
    { id: 'end', type: 'end', keep: true },
    { id: 'dropped', type: 'end', keep: true },
  ],
  edges: [
    { from: 'detect', to: 'classify', on: 'pass' },
    { from: 'classify', to: 'reviews', on: 'large' },
    { from: 'classify', to: 'end', on: 'pass' },
    { from: 'reviews', to: 'sub', on: 'pass' },
    { from: 'reviews', to: 'fix', on: 'fail', max: 2 },
    { from: 'fix', to: 'reviews', on: 'pass' },
    { from: 'sub', to: 'notify', on: 'shipped' },
    { from: 'sub', to: 'dropped', on: 'dropped' },
    { from: 'notify', to: 'result', on: 'pass' },
    { from: 'result', to: 'end', on: 'pass' },
  ],
};

/** @type {import('../engine/workflow.js').Workflow} */
const SHIP_CHECK = {
  start: 'slow',
  nodes: [
    { id: 'slow', type: 'command', title: 'Slow check', timeout: 1, run: 'sleep 20' },
    { id: 'ask', type: 'gate', title: 'Ship it?', message: 'The slow check: {out.slow}', choices: { ship: 'Ship it', drop: 'Drop the task' } },
    { id: 'done', type: 'end', outcome: 'shipped' },
    { id: 'gave-up', type: 'end', outcome: 'dropped' },
  ],
  edges: [
    { from: 'slow', to: 'done', on: 'pass' },
    { from: 'slow', to: 'ask', on: 'fail' },
    { from: 'ask', to: 'done', on: 'ship' },
    { from: 'ask', to: 'gave-up', on: 'drop' },
    { from: 'ask', to: 'slow', on: 'approved' },
  ],
};

test('command outputs, custom outcomes, parallel steps, retries, timeouts, nested workflows and gate choices', { timeout: 120000 }, async () => {
  const root = makeRepo();
  const ctl = fs.mkdtempSync(path.join(os.tmpdir(), 'sgb-fake-'));
  assert.deepEqual(saveWorkflow(root, 'ship-check', SHIP_CHECK).file, 'sgb-orchestrator/workflows/ship-check.json');
  saveWorkflow(root, 'power', POWER);
  assert.equal(sgb(root, ['new', 'Power', '--workflow', 'power']).status, 0);
  git(root, ['add', '-A']);
  git(root, ['commit', '-q', '-m', 'tasks']);

  fs.writeFileSync(path.join(ctl, 'next-outcome'), 'large'); // Classify picks its own outcome
  fs.writeFileSync(path.join(ctl, 'review-fail-once'), ''); // the data review (the one with changes) fails once
  let out = '';
  const run = spawn(process.execPath, [path.join(PKG, 'engine', 'sgb.js'), 'run', '1', '--set', 'scope=api', '--set', 'fast=true'], {
    cwd: root, env: testEnv({ FAKE_CLAUDE_DIR: ctl, SGB_GATE_POLL: '0.2' }),
  });
  run.stdout?.on('data', (x) => (out += x));
  run.stderr?.on('data', (x) => (out += x));
  const exited = new Promise((res) => run.once('close', res));
  const state = () => JSON.parse(fs.readFileSync(path.join(taskPath(root, 1), 'state.json'), 'utf8'));

  // the gate inside the nested workflow, after the slow check timed out
  await until(async () => fs.existsSync(path.join(taskPath(root, 1), 'state.json')) && state().waiting_kind === 'gate' ? true : null, 60000);
  let s = state();
  assert.equal(s.workflow, 'ship-check');
  assert.equal(s.node, 'ask');
  assert.deepEqual(s.stack, [{ workflow: 'power', step: 'sub' }]);
  assert.match(s.waiting_on, /^The slow check: $/, 'a timed-out command has no output');
  assert.match(sgb(root, ['choose', '1', 'later']).stderr, /Ship it\? doesn't offer "later": its choices are ship, drop/);
  const chose = sgb(root, ['choose', '1', 'ship', 'looks fine']);
  assert.equal(chose.status, 0, chose.stderr);
  assert.match(chose.stdout, /Task 1, Ship it\?: ship\./);

  assert.equal(await exited, 0, out);
  const log = fs.readFileSync(path.join(taskPath(root, 1), 'factory.log'), 'utf8');
  s = state();
  assert.deepEqual(s.inputs, { scope: 'api', fast: 'true' });
  assert.deepEqual(s.flags, { data_review: true, fast: true }, 'fast=true was preset by --set; data_review by the command');
  assert.equal(s.outputs.detect.files, '2');
  assert.match(s.outputs.detect.text, /scope is api, task 1/);
  assert.deepEqual(s.stack, []);

  // parallel branches, the lint retry, the data review's failure going to Fix, the timeout
  for (const b of ['rev_core', 'rev_data', 'lint']) assert.match(log, new RegExp(`branch: ${b} `));
  assert.match(log, /Lint: failed; trying again \(1 of 1\)/);
  assert.match(log, /Slow check: failed/);
  assert.match(log, /back in workflow power: Ship check ended "shipped"/);
  assert.match(log, /Notify: passed/);
  const prompts = fs.readFileSync(path.join(ctl, 'prompts.log'), 'utf8').split('=====\n').filter(Boolean);
  const classify = prompts.find((p) => p.includes('Classify it.')) ?? '';
  assert.match(classify, /Files: 2\. Detect said: scope is api, task 1/);
  assert.match(classify, /Feedback from the previous step \(Detect\):\n`[^`]+` output \(full: [^)]+\), the last 40 lines:\nscope is api, task 1/);
  assert.match(classify, /- large: more than one file/);
  assert.match(classify, /Optional: earlier tasks in \S+tasks\.md and \S+\/archive\/ .*Look there only if you think related work was done before/);
  const fix = prompts.find((p) => p.includes('Fix each problem')) ?? '';
  assert.match(fix, /### Data review \(fail\)\nsrc\/feature\.js:1 the export name says nothing/);
  assert.doesNotMatch(fix, /### Lint/, 'the lint passed on its retry');
  const result = prompts.find((p) => p.includes('write a line starting "Result: "')) ?? '';
  assert.doesNotMatch(result, /Feedback from the previous step/, 'Notify passed with nothing to pass on');
  const feedback = fs.readFileSync(path.join(taskPath(root, 1), 'feedback.md'), 'utf8');
  assert.match(feedback, /a person, at Ship it\?\n\nlooks fine/);
  assert.match(feedback, /`sleep 20` timed out after 1s/);
  assert.match(fs.readFileSync(tasksMd(root), 'utf8'), /## Task 1: Power\nResult: fake/);
});

test('sgb run --workflow: overrides the task\'s Workflow: line for a new run; a started run keeps its own', { timeout: 60000 }, async () => {
  const root = makeRepo();
  const quick = (/** @type {string} */ msg) => ({
    start: 'say',
    nodes: [{ id: 'say', type: 'command', title: 'Say', run: `echo ${msg}` }, { id: 'end', type: 'end', keep: true }],
    edges: [{ from: 'say', to: 'end', on: 'pass' }],
  });
  saveWorkflow(root, 'one', /** @type {any} */ (quick('ran-one')));
  saveWorkflow(root, 'two', /** @type {any} */ (quick('ran-two')));
  assert.equal(sgb(root, ['new', 'Pick', '--workflow', 'one']).status, 0);
  git(root, ['add', '-A']);
  git(root, ['commit', '-q', '-m', 'tasks']);

  assert.match(sgb(root, ['run', '1', '--workflow', 'nope']).stderr, /no workflow "nope"/);
  const r = sgb(root, ['run', '1', '--workflow', 'two']);
  assert.equal(r.status, 0, r.stdout + r.stderr);
  const state = JSON.parse(fs.readFileSync(path.join(taskPath(root, 1), 'state.json'), 'utf8'));
  assert.equal(state.workflow, 'two', 'the flag wins over the task\'s "Workflow: one" line');
  assert.match(fs.readFileSync(path.join(taskPath(root, 1), 'factory.log'), 'utf8'), /run: workflow two/);
  assert.match(sgb(root, ['run', '1', '--workflow', 'one']).stderr, /already has a run using workflow "two"/);
});

test('cost: shown only when billed per token (an API key), never on a subscription', { timeout: 60000 }, async () => {
  const { listTasks } = await import('../engine/state.js');
  for (const [env, billed] of /** @type {const} */ ([[{}, false], [{ ANTHROPIC_API_KEY: 'sk-test' }, true]])) {
    const root = makeRepo();
    saveWorkflow(root, 'one', /** @type {any} */ ({
      start: 'say',
      nodes: [{ id: 'say', type: 'command', title: 'Say', run: 'echo hi' }, { id: 'end', type: 'end', keep: true }],
      edges: [{ from: 'say', to: 'end', on: 'pass' }],
    }));
    assert.equal(sgb(root, ['new', 'Cost', '--workflow', 'one']).status, 0);
    git(root, ['add', '-A']);
    git(root, ['commit', '-q', '-m', 'tasks']);
    const r = spawnSync(process.execPath, [path.join(PKG, 'engine', 'sgb.js'), 'run', '1'], { cwd: root, encoding: 'utf8', env: testEnv(env) });
    assert.equal(r.status, 0, r.stdout + r.stderr);
    assert.equal(JSON.parse(fs.readFileSync(path.join(taskPath(root, 1), 'state.json'), 'utf8')).api_billing, billed);
    const log = fs.readFileSync(path.join(taskPath(root, 1), 'factory.log'), 'utf8');
    if (billed) assert.match(log, /Done\. Total cost \$0\b/);
    else assert.doesNotMatch(log, /cost/i);
    const t = listTasks(root).find((x) => x.number === 1);
    assert.equal(t?.cost, billed ? 0 : null);
  }
});
