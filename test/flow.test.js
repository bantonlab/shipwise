import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { checkFlow, fieldsOf, fill } from '../lib/flow.js';
import { PKG } from './helpers.js';

/**
 * A default workflow, as shipped.
 *
 * @param {string} name - Its name.
 * @returns {any} The flow.
 */
function shipped(name) {
  return JSON.parse(fs.readFileSync(path.join(PKG, 'templates', 'flows', `${name}.json`), 'utf8'));
}

/**
 * A small flow: start → work → end, changed by fn.
 *
 * @param {(flow: any) => void} [fn] - The change.
 * @returns {any} The flow.
 */
function small(fn = () => {}) {
  const flow = {
    version: 2,
    name: 'small',
    description: 'One agent.',
    nodes: [
      { id: 'start', kind: 'start', title: 'Task' },
      { id: 'work', kind: 'agent', title: 'Work', context: 'fresh', prompt: 'Do {{task}}' },
      { id: 'end', kind: 'end', title: 'Done' },
    ],
    edges: [
      { id: 'e1', from: 'start', to: 'work', on: 'next' },
      { id: 'e2', from: 'work', to: 'end', on: 'next' },
    ],
  };
  fn(flow);
  return flow;
}

test('the default workflows have no errors or warnings', () => {
  for (const name of ['build', 'feature', 'review']) {
    assert.deepEqual(checkFlow(shipped(name)), { errors: [], warnings: [] }, name);
  }
});

test('the checks catch broken graphs, contexts and placeholders', () => {
  /**
   * A changed flow's errors, as one string.
   *
   * @param {(flow: any) => void} fn - The change.
   * @returns {string} Its errors.
   */
  const errors = (fn) => checkFlow(small(fn)).errors.join('\n');

  assert.equal(errors(() => {}), '');
  assert.match(errors((f) => { f.nodes.push({ id: 'start2', kind: 'start', title: 'Again' }); }), /start/);
  assert.match(errors((f) => { f.edges.push({ id: 'e3', from: 'work', to: 'nowhere', on: 'next' }); }), /nowhere/);
  assert.match(errors((f) => { f.edges[1].on = 'approved'; }), /approved/);
  assert.match(errors((f) => { f.nodes[1].context = 'continue'; }), /continue/i);
  assert.match(errors((f) => { f.nodes[1].prompt = 'Use {{later.summary}}'; }), /later/);
  assert.equal(errors((f) => { f.nodes[1].decides = 'Did it pass?'; }), '', 'a next edge covers both answers');
  assert.match(errors((f) => { f.nodes[1].decides = 'Did it pass?'; f.edges[1].on = 'pass'; }), /pass and a fail edge/);
  assert.match(errors((f) => { f.nodes[1].id = 'task'; }), /task/);
  assert.match(errors((f) => { f.edges[1].max = 50; }), /max/);
});

test('an unreachable node is a warning, not an error', () => {
  const check = checkFlow(small((f) => { f.nodes.push({ id: 'lost', kind: 'end', title: 'Lost' }); }));
  assert.deepEqual(check.errors, []);
  assert.match(check.warnings.join('\n'), /Lost/);
});

test('placeholders fill from the task, args and earlier outputs', () => {
  const text = fill('{{task}} on {{args.base}}: {{commit.commit}} {{commit}} {{review.feedback}} {{later.x}}', {
    task: 'Fix it',
    args: { base: 'main' },
    outputs: {
      commit: { summary: 'Committed.', commit: 'abc123' },
      review: { feedback: ['one', 'two'] },
    },
  });
  assert.match(text, /^Fix it on main: abc123 \{\n {2}"summary": "Committed\."/, 'a whole output is shown as JSON');
  assert.match(text, /- one\n- two/);
  assert.match(text, /not available yet/);
  assert.deepEqual(fieldsOf({ kind: 'agent', decides: 'q', outputs: [{ name: 'commit', type: 'text' }] }),
    ['summary', 'passed', 'commit']);
});

test('an agent follows a list of skills, and older flows naming one skill still pass', () => {
  /**
   * A flow with its agent's skills changed, and its errors as one string.
   *
   * @param {Record<string, unknown>} fields - The skill fields to set on the agent.
   * @returns {string} Its errors.
   */
  const errors = (fields) => checkFlow(small((f) => { Object.assign(f.nodes[1], fields); })).errors.join('\n');

  assert.equal(errors({ skills: ['shp-build', 'pstack:deslop'] }), '');
  assert.equal(errors({ skill: 'shp-build' }), '');
  assert.match(errors({ skill: 'shp-build', skills: ['shp-plan'] }), /skills list only/);
  assert.match(errors({ skills: ['shp-build', 'shp-build'] }), /twice/);
  assert.match(errors({ skills: ['../etc'] }), /isn't a skill name/);
});
