import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { PKG, writeJson } from './helpers.js';

const HOOK = path.join(PKG, 'templates', 'hooks', 'shipwise-stop.mjs');

/** Run the hook as Claude Code does: JSON on stdin, project dir in the environment. @param {string} root @param {object} input */
function stop(root, input) {
  const r = spawnSync(process.execPath, [HOOK], { input: JSON.stringify(input), encoding: 'utf8', env: { ...process.env, CLAUDE_PROJECT_DIR: root } });
  assert.equal(r.status, 0, r.stderr);
  return r.stdout ? JSON.parse(r.stdout) : null;
}

function project() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'shipwise-hook-'));
  const run = path.join(root, 'shipwise', 'tasks', 'ann', 'runs', 'task-4');
  return { root, runJson: path.join(run, 'run.json') };
}

test("blocks the stop while this session's run is running, and lets it through once it waits or hands off", () => {
  const { root, runJson } = project();
  writeJson(runJson, { task: 4, session: 'S1', status: 'running', stage: 'review' });
  const blocked = stop(root, { session_id: 'S1' });
  assert.equal(blocked.decision, 'block');
  assert.match(blocked.reason, /Task 4 is still running \(stage: review\)/);
  assert.match(blocked.reason, /shipwise\/tasks\/ann\/runs\/task-4\/run\.json/);

  for (const status of ['waiting', 'review']) {
    writeJson(runJson, { task: 4, session: 'S1', status, stage: 'review' });
    assert.equal(stop(root, { session_id: 'S1' }), null, status);
  }
});

test("ignores other sessions' runs, and allows the stop when there's no run or bad input", () => {
  const { root, runJson } = project();
  writeJson(runJson, { task: 4, session: 'S1', status: 'running', stage: 'build' });
  assert.equal(stop(root, { session_id: 'S2' }), null);
  assert.equal(stop(root, {}), null);
  fs.writeFileSync(runJson, '{ broken');
  assert.equal(stop(root, { session_id: 'S1' }), null);
  const empty = fs.mkdtempSync(path.join(os.tmpdir(), 'shipwise-hook-'));
  assert.equal(stop(empty, { session_id: 'S1' }), null);
  const r = spawnSync(process.execPath, [HOOK], { input: 'not json', encoding: 'utf8' });
  assert.equal(r.status, 0);
  assert.equal(r.stdout, '');
});

test('gives up after 3 blocks at the same stage, and counts again when the stage moves on', () => {
  const { root, runJson } = project();
  writeJson(runJson, { task: 4, session: 'S1', status: 'running', stage: 'build' });
  for (let i = 0; i < 3; i++) assert.equal(stop(root, { session_id: 'S1' })?.decision, 'block', `block ${i + 1}`);
  assert.equal(stop(root, { session_id: 'S1' }), null);
  assert.equal(stop(root, { session_id: 'S1' })?.decision, 'block', 'counting starts again after giving up');

  writeJson(runJson, { task: 4, session: 'S1', status: 'running', stage: 'test' });
  for (let i = 0; i < 3; i++) assert.equal(stop(root, { session_id: 'S1' })?.decision, 'block', `test block ${i + 1}`);
});
