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
import { FAKE_BIN, PKG, USER, makeRepo, sgb, signIn, taskPath, until } from './helpers.js';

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
  description: 'build, lint, tests with a fix loop, QA, review',
  start: 'spec',
  nodes: [
    { id: 'spec', type: 'gate', title: 'Spec', file: 'spec.md', key: 'status', approve: 'approved' },
    { id: 'build', type: 'skill', title: 'Build', session: 'builder', prompt: 'Implement every unchecked task in {tasks}, phase by phase.' },
    { id: 'lint', type: 'command', title: 'Lint', run: 'true' },
    { id: 'tests', type: 'command', title: 'Tests', run: 'test -f {task}/pass-marker' },
    { id: 'fix', type: 'command', title: 'Fix', run: 'touch {task}/pass-marker' },
    { id: 'qa', type: 'gate', title: 'QA', file: 'tasks.md', key: 'qa', approve: 'signed-off', changes: 'changes_requested' },
    { id: 'review', type: 'review', title: 'Review', bundles: ['core'], rounds: 2, commit: true },
    { id: 'end', type: 'end', title: 'Done' },
  ],
  edges: [
    { from: 'spec', to: 'build', on: 'approved' },
    { from: 'build', to: 'lint', on: 'pass' },
    { from: 'lint', to: 'tests', on: 'pass' },
    { from: 'tests', to: 'qa', on: 'pass' },
    { from: 'tests', to: 'fix', on: 'fail', max: 2 },
    { from: 'fix', to: 'tests', on: 'pass' },
    { from: 'qa', to: 'review', on: 'approved' },
    { from: 'qa', to: 'build', on: 'changes' },
    { from: 'review', to: 'end', on: 'pass' },
  ],
};

const T = `/api/runs/${USER}/widgets`;
/** Wait until the live run (holding its lock) waits at `node`. @param {string} node @param {'gate' | 'stuck'} kind */
const waitAt = (node, kind) => until(async () => {
  const r = (await c.get(T)).data;
  return r.running && r.node === node && r.waiting === kind ? r : null;
}, 60000);

test('a run of a custom workflow, decided entirely through the dashboard API', { timeout: 120000 }, async () => {
  // the workflow, made and saved like the editor does
  const saved = await c.post('/api/workflows/lean', { workflow: LEAN, layout: { spec: { x: 0, y: 0 } } });
  assert.equal(saved.status, 200, JSON.stringify(saved.data));

  // a task on that workflow, started from a terminal; it stays running and waits at gates
  assert.equal(sgb(root, ['new', 'widgets', '--workflow', 'lean']).status, 0);
  fs.writeFileSync(path.join(ctl, 'block-once'), ''); // the first Build reports blocked
  let out = '';
  run = spawn(process.execPath, [path.join(PKG, 'engine', 'sgb.js'), 'run', 'widgets'], {
    cwd: root,
    env: { ...process.env, PATH: `${FAKE_BIN}${path.delimiter}${process.env.PATH}`, FAKE_CLAUDE_DIR: ctl, SGB_GATE_POLL: '0.2' },
  });
  run.stdout?.on('data', (x) => (out += x));
  run.stderr?.on('data', (x) => (out += x));
  const exited = new Promise((res) => run?.once('close', res));

  let r = await waitAt('spec', 'gate');
  assert.ok(r.running, 'the run holds its lock while it waits');
  assert.equal((await c.get('/api/runs?workflow=lean')).data.runs[0].waiting_kind, 'gate');
  assert.equal((await c.post(`${T}/approve`)).status, 200);

  // Build was blocked and has no fail arrow: it waits for a person; continue as passed
  r = await waitAt('build', 'stuck');
  assert.match(r.reason, /Build ended "fail"/);
  assert.equal((await c.post(`${T}/approve`)).status, 200);

  // lint → tests fail → fix → tests pass → QA
  r = await waitAt('qa', 'gate');
  assert.ok(r.taken.includes('tests->fix') && r.taken.includes('fix->tests'), r.taken.join());
  assert.equal(r.canChange, true);

  // request changes at QA: the note becomes a task and the run goes back to Build
  assert.equal((await c.post(`${T}/changes`, { note: 'Save stays enabled' })).status, 200);
  await until(async () => (await c.get(T)).data.taken.includes('qa->build'), 30000);
  r = await waitAt('qa', 'gate');
  assert.match(fs.readFileSync(path.join(taskPath(root, 'widgets'), 'tasks.md'), 'utf8'), /- \[x\] Save stays enabled/);

  // approve QA → review escalates (no fail arrow): run it again → clean → done
  fs.writeFileSync(path.join(ctl, 'escalate-once'), '');
  assert.equal((await c.post(`${T}/approve`)).status, 200);
  r = await waitAt('review', 'stuck');
  assert.equal((await c.post(`${T}/changes`, { note: 'Soft-delete widgets' })).status, 200);
  const code = await exited;
  assert.equal(code, 0, out);
  r = (await c.get(T)).data;
  assert.equal(r.done, true);
  assert.equal(r.node, 'end');
  assert.ok(!r.running);
  assert.ok(r.log.some((/** @type {any} */ l) => /Done\. Total cost/.test(l.text)));
  assert.match(out, /Waiting on you at "Spec"/);
  const state = JSON.parse(fs.readFileSync(path.join(taskPath(root, 'widgets'), 'state.json'), 'utf8'));
  assert.equal(state.workflow, 'lean');
  assert.equal(state.counts['qa>build:changes'], 1);
});
