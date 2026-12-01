import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import {
  currentAction, gotoNode, listShipwiseRuns, parseReply, readRun, record, saveFlow, startRun, stopRun,
} from '../lib/engine.js';
import { PKG, tempRepo } from './helpers.js';

/**
 * A repo with the default build workflow.
 *
 * @returns {string} Its root.
 */
function repoWithBuild() {
  const root = tempRepo();
  const flow = JSON.parse(fs.readFileSync(path.join(PKG, 'templates', 'flows', 'build.json'), 'utf8'));
  saveFlow(root, 'build', flow);
  return root;
}

/**
 * An agent's reply, ending in the JSON block the prompt asks for.
 *
 * @param {Record<string, unknown>} fields - The block's fields.
 * @returns {string} The reply.
 */
function reply(fields) {
  return `Done, details below.\n\n\`\`\`json\n${JSON.stringify(fields)}\n\`\`\`\n`;
}

test('a reply is read from its last json block, with the text before it as a fallback summary', () => {
  assert.deepEqual(parseReply(reply({ summary: 'S', passed: true })), { summary: 'S', passed: true });
  assert.deepEqual(parseReply('Just words.'), { summary: 'Just words.' });
  assert.equal(parseReply('Text\n```json\n{"commit":"abc"}\n```').summary, 'Text');
});

test('a build run goes implement → commit → ui review → your review, and approval finishes it', () => {
  const root = repoWithBuild();
  let { run, action } = startRun(root, 'build', { task: 'Add a dark mode toggle', session: 'sess-1' });
  assert.equal(run.status, 'running');
  assert.equal(run.session, 'sess-1');
  assert.equal(action.kind, 'agent');
  assert.equal(action.node, 'implement');
  assert.equal(action.mode, 'fresh');
  assert.match(String(action.prompt), /Add a dark mode toggle/);
  assert.match(String(action.next), /next .* --node implement/);

  ({ action } = record(root, run.id, {
    node: 'implement', agentId: 'agent-a', reply: reply({ summary: 'Built it.', decisions: [], check_by_hand: [] }),
  }));
  assert.equal(action.node, 'commit');
  assert.equal(action.mode, 'fresh');

  ({ action } = record(root, run.id, { node: 'commit', agentId: 'agent-b', reply: reply({ summary: 'Committed.', commit: 'abc1234', open: [] }) }));
  assert.equal(action.node, 'ui_review');
  assert.match(String(action.prompt), /abc1234/, 'the handoff brief names the commit');

  ({ action } = record(root, run.id, { node: 'ui_review', agentId: 'agent-c', reply: reply({ summary: 'Looks right.', looked_at: [], fixed: [], for_you: [] }) }));
  assert.equal(action.kind, 'gate');
  assert.equal(readRun(root, run.id).status, 'waiting');
  assert.match(String(action.recap), /Built it\./);

  ({ action } = record(root, run.id, { node: 'review', outcome: 'approved' }));
  assert.equal(action.node, 'recommit');
  ({ run, action } = record(root, run.id, { node: 'recommit', agentId: 'agent-d', reply: reply({ summary: 'All green.', commit: 'def5678', open: [] }) }));
  assert.equal(action.kind, 'done');
  assert.equal(run.status, 'done');
  assert.deepEqual(listShipwiseRuns(root).map((each) => each.id), [run.id]);
});

test('asking for changes continues the implementing agent, and the loop stops as stuck after its tries', () => {
  const root = repoWithBuild();
  const { run } = startRun(root, 'build', { task: 'Tidy the header' });
  record(root, run.id, { node: 'implement', agentId: 'agent-a', reply: reply({ summary: 'Tidied.' }) });

  /**
   * Takes the run from commit to the review gate.
   */
  const toGate = () => {
    record(root, run.id, { node: 'commit', agentId: 'c', reply: reply({ summary: 'Committed.', commit: 'abc' }) });
    record(root, run.id, { node: 'ui_review', agentId: 'u', reply: reply({ summary: 'Fine.' }) });
  };

  for (let round = 1; round <= 3; round += 1) {
    toGate();
    const { action } = record(root, run.id, { node: 'review', outcome: 'changes', feedback: `Round ${round}: bigger logo` });
    assert.equal(action.node, 'feedback');
    assert.equal(action.mode, 'continue');
    assert.equal(action.agentId, 'agent-a', 'the same agent that implemented it');
    assert.match(String(action.prompt), new RegExp(`Round ${round}: bigger logo`));
    record(root, run.id, { node: 'feedback', agentId: 'agent-a', reply: reply({ summary: 'Bigger.' }) });
  }

  toGate();
  const { run: stuck, action } = record(root, run.id, { node: 'review', outcome: 'changes', feedback: 'Again' });
  assert.equal(stuck.status, 'stuck');
  assert.equal(action.kind, 'stuck');
  assert.match(String(action.message), /3 tries/);

  // the person decides: go back to the review anyway, then stop
  assert.equal(gotoNode(root, run.id, 'review').action.kind, 'gate');
  assert.equal(currentAction(root, run.id).action.kind, 'gate');
  assert.equal(stopRun(root, run.id).status, 'stopped');
  assert.throws(() => record(root, run.id, { node: 'review', outcome: 'approved' }));
});

test('a node out of turn, or a workflow with errors, is refused', () => {
  const root = repoWithBuild();
  const { run } = startRun(root, 'build', { task: 'x' });
  assert.throws(() => record(root, run.id, { node: 'commit', reply: '' }), /at implement/);
  assert.throws(() => startRun(root, 'build', { task: '  ' }), /task/);

  saveFlow(root, 'broken', { version: 2, name: 'broken', description: 'd', nodes: [], edges: [] });
  assert.throws(() => startRun(root, 'broken', { task: 'x' }), /errors/);
});

test("an agent's prompt tells it to follow each of its skills, in order", () => {
  const root = repoWithBuild();
  const flow = JSON.parse(fs.readFileSync(path.join(PKG, 'templates', 'flows', 'build.json'), 'utf8'));
  const first = flow.nodes.find((/** @type {any} */ n) => n.kind === 'agent');
  first.skills = ['shp-build', 'pstack:deslop'];
  saveFlow(root, 'build', flow);
  const { action } = startRun(root, 'build', { task: 'Add a dark mode toggle', session: 'sess-1' });

  const prompt = String(action.prompt);
  assert.match(prompt, /the earlier one wins/);
  assert.ok(prompt.indexOf('shp-build') < prompt.indexOf('pstack:deslop'), 'in the order listed');
  assert.match(prompt, /Load the pstack:deslop skill with the Skill tool/);
});
