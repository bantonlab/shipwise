import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { checkFlow } from '../lib/flow.js';
import {
  addAfter, freeBranches, insertOnEdge, nearestBox, nearestSide, newNode, placeholdersFor,
} from '../ui/src/flow.js';
import { PKG } from './helpers.js';

/**
 * The feature workflow, as shipped.
 *
 * @returns {any} The flow.
 */
function feature() {
  return JSON.parse(fs.readFileSync(path.join(PKG, 'templates', 'flows', 'feature.json'), 'utf8'));
}

test('values from steps that only run before a node when the run loops back are listed last, as later', () => {
  const groups = placeholdersFor(feature(), 'commit');
  const later = groups.filter((group) => group.later).map((group) => group.group);
  const first = groups.filter((group) => !group.later).map((group) => group.group);

  assert.ok(first.includes('Implement'));
  assert.ok(later.includes('Your review') && later.includes('Apply feedback') && later.includes('Fix findings'));
  assert.deepEqual(groups.map((group) => group.later), [...first.map(() => false), ...later.map(() => true)]);
  const decisions = groups.flatMap((group) => group.items).find((item) => item.ref === 'implement.decisions');
  assert.match(decisions?.hint ?? '', /calls a person might make differently/);
});

test('a step inserted on a transition takes it over and goes on to where it led, and the flow stays valid', () => {
  const flow = feature();
  const step = newNode(flow, 'command', { x: 400, y: 0 });
  step.run = 'npm run lint';
  insertOnEdge(flow, 'e6', step);

  assert.deepEqual(flow.edges.find((/** @type {any} */ e) => e.id === 'e6'), { id: 'e6', from: 'implement', to: step.id, on: 'next' });
  assert.ok(flow.edges.some((/** @type {any} */ e) => e.from === step.id && e.to === 'commit' && e.on === 'next'));
  assert.deepEqual(checkFlow(flow).errors, []);
});

test('a card offers only the branches it has no edge for, and adding after one uses its free outcome', () => {
  const flow = feature();
  const reviews = flow.nodes.find((/** @type {any} */ n) => n.id === 'reviews');
  const implement = flow.nodes.find((/** @type {any} */ n) => n.id === 'implement');

  assert.deepEqual(freeBranches(flow, reviews), []);
  assert.deepEqual(freeBranches(flow, implement), ['pass', 'fail']);

  const gate = flow.nodes.find((/** @type {any} */ n) => n.id === 'review');
  const added = newNode(flow, 'agent', { x: 0, y: 2000 });
  addAfter(flow, gate.id, added);
  assert.ok(!flow.edges.some((/** @type {any} */ e) => e.to === added.id), 'a gate with both outcomes used gets no new edge');
});

test('a connection dropped on a card connects to it, and one dropped beside a card to none', () => {
  const boxes = [
    { id: 'a', x: 0, y: 0, width: 260, height: 90 },
    { id: 'b', x: 0, y: 150, width: 260, height: 90 },
  ];

  assert.equal(nearestBox(boxes, { x: 100, y: 40 }, 0), 'a', 'on a card');
  assert.equal(nearestBox(boxes, { x: 100, y: 130 }, 0), null, 'in the gap between two');
  assert.equal(nearestBox(boxes, { x: 270, y: 40 }, 0), null, 'just beside a card');
});

test('a snapped connection lands on the side of the card that faces the card it comes from', () => {
  const box = { x: 0, y: 200, width: 260, height: 90 };

  assert.equal(nearestSide(box, { x: 130, y: 50 }).side, 'top', 'from above');
  assert.equal(nearestSide(box, { x: 600, y: 245 }).side, 'right', 'from the right');
  assert.equal(nearestSide(box, { x: 130, y: 500 }).side, 'bottom', 'from below');
});
