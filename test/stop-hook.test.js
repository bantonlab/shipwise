/**
 * Tests the Stop hook (templates/hooks/shipwise-stop.mjs) as Claude Code runs it: it blocks a
 * stop only while this session's run is running, allows it on anything unexpected, and gives up
 * after 3 blocks at one stage.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { PKG, writeJson } from './helpers.js';

const HOOK = path.join(PKG, 'templates', 'hooks', 'shipwise-stop.mjs');

/**
 * Runs the hook as Claude Code does: JSON on stdin, the project folder in the environment.
 *
 * @param {string} root - The project folder.
 * @param {object} input - The hook input, such as `{ session_id }`.
 * @returns {any} The hook's parsed output, or null when it printed nothing.
 */
function stop(root, input) {
  const result = spawnSync(process.execPath, [HOOK], {
    input: JSON.stringify(input),
    encoding: 'utf8',
    env: { ...process.env, CLAUDE_PROJECT_DIR: root },
  });
  assert.equal(result.status, 0, result.stderr);

  return result.stdout ? JSON.parse(result.stdout) : null;
}

/**
 * An empty project folder, and where task 4's run.json for user "ann" would go in it.
 *
 * @returns {{ root: string, runJson: string }} The folder and the run.json path.
 */
function project() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'shipwise-hook-'));
  const runDir = path.join(root, 'shipwise', 'tasks', 'ann', 'runs', 'task-4');

  return { root, runJson: path.join(runDir, 'run.json') };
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

  // stdin that isn't JSON at all must still exit cleanly and print nothing
  const notJson = spawnSync(process.execPath, [HOOK], { input: 'not json', encoding: 'utf8' });
  assert.equal(notJson.status, 0);
  assert.equal(notJson.stdout, '');
});

test('gives up after 3 blocks at the same stage, and counts again when the stage moves on', () => {
  const { root, runJson } = project();
  writeJson(runJson, { task: 4, session: 'S1', status: 'running', stage: 'build' });

  for (let i = 0; i < 3; i++) {
    assert.equal(stop(root, { session_id: 'S1' })?.decision, 'block', `block ${i + 1}`);
  }
  assert.equal(stop(root, { session_id: 'S1' }), null);
  assert.equal(
    stop(root, { session_id: 'S1' })?.decision,
    'block',
    'counting starts again after giving up',
  );

  writeJson(runJson, { task: 4, session: 'S1', status: 'running', stage: 'test' });
  for (let i = 0; i < 3; i++) {
    assert.equal(stop(root, { session_id: 'S1' })?.decision, 'block', `test block ${i + 1}`);
  }
});
