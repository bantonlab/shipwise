import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { checkFlow, fieldsOf } from '../lib/flow.js';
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

test('an agent node offers its summary, its pass/fail answer and its declared fields', () => {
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

test('the workflow-building skill\'s example passes the checks, with only the warning it explains', () => {
  const skill = fs.readFileSync(path.join(PKG, 'templates', 'commands', 'shipwise-workflows', 'SKILL.md'), 'utf8');
  const example = skill.split('## Example')[1].match(/```json\n([\s\S]*?)```/)?.[1] ?? '';
  const check = checkFlow(JSON.parse(example), { models: ['opus'] });
  assert.deepEqual(check.errors, []);
  assert.deepEqual(check.warnings, ['"Your review" has no changes edge, so asking for changes stops the run']);
});

test('a node may name only the repo\'s models, when the repo lists them', () => {
  const flow = shipped('build');
  flow.nodes[1].model = 'gemini-3-pro';
  assert.deepEqual(checkFlow(flow).warnings, [], 'no list: any model');
  assert.match(checkFlow(flow, { models: ['opus', 'sonnet'] }).warnings.join('\n'), /model "gemini-3-pro" isn't in this repo's models \(opus, sonnet\)/);
  assert.deepEqual(checkFlow(flow, { models: ['gemini-3-pro'] }).warnings, []);
  flow.nodes[1].model = 'two words';
  assert.match(checkFlow(flow).errors.join('\n'), /the model is a name/);
});
