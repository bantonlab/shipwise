import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { listShipwiseRuns, readRun } from '../lib/records.js';
import { cli, tempRepo } from './helpers.js';

test('a run record Claude wrote by hand is read with defaults, against the flow file when it has no snapshot', () => {
  const root = tempRepo();
  cli(root, ['init']);
  const runs = path.join(root, '.shipwise', 'runs');
  fs.mkdirSync(path.join(runs, '20261201-151200-build-3fa9'), { recursive: true });
  fs.writeFileSync(path.join(runs, '20261201-151200-build-3fa9', 'run.json'), JSON.stringify({
    flow: 'build',
    task: 'Add a footer',
    status: 'thinking',
    started: '2026-12-01T15:12:00Z',
    current: 'implement',
    steps: [{ node: 'implement', kind: 'agent', title: 'Implement', status: 'running' }, null],
  }));
  fs.mkdirSync(path.join(runs, '20261130-090000-build-0000'));
  fs.writeFileSync(path.join(runs, '20261130-090000-build-0000', 'run.json'), '{ not json');

  const run = readRun(root, '20261201-151200-build-3fa9');
  assert.equal(run.status, 'running', 'an unknown status reads as running');
  assert.equal(run.updated, '2026-12-01T15:12:00Z');
  assert.ok(run.snapshot.nodes.some((/** @type {any} */ node) => node.id === 'implement'), 'the flow from its file');
  assert.equal(run.steps.length, 1);
  assert.deepEqual([run.outputs, run.agents, run.taken, run.args], [{}, {}, {}, {}]);

  assert.deepEqual(listShipwiseRuns(root).map((each) => each.id), ['20261201-151200-build-3fa9'],
    'a record that isn\'t JSON is left out');
  assert.throws(() => readRun(root, '../etc'), /not a run id/);
});
