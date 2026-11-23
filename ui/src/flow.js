/**
 * Editing a flow on the page: new nodes, edges' outcomes, and the placeholders a node can use.
 * The rules match lib/flow.js, which the server checks with.
 */

/**
 * The fields a node's output has, which later placeholders can name.
 *
 * @param {any} node - The node.
 * @returns {string[]} The field names.
 */
export function fieldsOf(node) {
  switch (node?.kind) {
    case 'agent':
      return ['summary', ...(node.decides ? ['passed'] : []), ...(node.outputs ?? []).map((/** @type {any} */ f) => f.name)];
    case 'parallel':
      return ['results', ...(node.verify ? ['confirmed'] : [])];
    case 'command':
      return ['exitCode', 'output'];
    case 'gate':
      return ['approved', 'feedback'];
    default:
      return [];
  }
}

/**
 * The nodes that can run before a node: everything with a path to it.
 *
 * @param {any} flow - The flow.
 * @param {string} id - The node.
 * @returns {any[]} Those nodes, nearest first, without the node itself.
 */
export function upstream(flow, id) {
  const seen = new Set([id]);
  /** @type {any[]} */
  const found = [];
  const queue = [id];
  while (queue.length) {
    const at = /** @type {string} */ (queue.shift());
    for (const edge of flow.edges) {
      if (edge.to !== at || seen.has(edge.from)) continue;
      seen.add(edge.from);
      queue.push(edge.from);
      const node = flow.nodes.find((/** @type {any} */ each) => each.id === edge.from);
      if (node) found.push(node);
    }
  }

  return found;
}

/**
 * The nodes a run can reach from its start without passing through a node: the ones that may
 * have run by the first time that node does.
 *
 * @param {any} flow - The flow.
 * @param {string} avoid - The node not to pass through.
 * @returns {Set<string>} Their ids.
 */
function reachableAvoiding(flow, avoid) {
  const start = flow.nodes.find((/** @type {any} */ n) => n.kind === 'start');
  const seen = new Set(start && start.id !== avoid ? [start.id] : []);
  const queue = [...seen];
  while (queue.length) {
    const at = queue.shift();
    for (const edge of flow.edges) {
      if (edge.from !== at || edge.to === avoid || seen.has(edge.to)) continue;
      seen.add(edge.to);
      queue.push(edge.to);
    }
  }

  return seen;
}

/** What each built-in output field holds. */
const BUILT_IN_HINTS = /** @type {Record<string, Record<string, string>>} */ ({
  agent: { summary: 'What it did and found, in a few lines. Every agent returns one.' },
  parallel: {
    results: "Each of its agents' outputs.",
    confirmed: 'The findings its skeptics confirmed.',
  },
  command: { exitCode: "The command's exit code; 0 passed.", output: 'What the command printed.' },
  gate: {
    approved: 'Whether you approved. Every review returns it.',
    feedback: 'What you asked to change. Every review returns it.',
  },
});

/**
 * What one of a node's output fields holds, in words.
 *
 * @param {any} node - The node.
 * @param {string} field - The field.
 * @returns {string} The description.
 */
function hintFor(node, field) {
  if (node.kind === 'agent' && field === 'passed') return `Its yes/no answer to: ${node.decides}`;
  const declared = (node.outputs ?? []).find((/** @type {any} */ f) => f.name === field);
  if (declared) return `${declared.description || `A ${declared.type ?? 'text'}`}. A field this node declares.`;
  return BUILT_IN_HINTS[node.kind]?.[field] ?? '';
}

/**
 * One placeholder a text can use.
 *
 * @typedef {object} Placeholder
 * @property {string} ref - What goes between the braces, such as implement.decisions.
 * @property {string} hint - What it holds.
 */

/**
 * The placeholders a node's texts can use: the task, the args, and earlier nodes' fields. A
 * node that only runs before this one when the run loops back (a review after it whose
 * changes edge returns here) is marked later: on the first pass it has no output yet.
 *
 * @param {any} flow - The flow.
 * @param {string} id - The node.
 * @returns {{ group: string, later: boolean, items: Placeholder[] }[]} The placeholders,
 *   grouped by node, the first-pass ones first.
 */
export function placeholdersFor(flow, id) {
  const run = {
    group: 'This run',
    later: false,
    items: [
      { ref: 'task', hint: 'The task given to /shipwise.' },
      ...(flow.args ?? []).map((/** @type {any} */ a) => ({ ref: `args.${a.name}`, hint: `The ${a.name} argument given to /shipwise.` })),
    ],
  };
  const first = reachableAvoiding(flow, id);
  const groups = upstream(flow, id)
    .filter((node) => fieldsOf(node).length)
    .map((node) => ({
      group: node.title || node.id,
      later: !first.has(node.id),
      items: fieldsOf(node).map((field) => ({ ref: `${node.id}.${field}`, hint: hintFor(node, field) })),
    }));

  return [run, ...groups.filter((g) => !g.later), ...groups.filter((g) => g.later)];
}

/**
 * The outcomes a node's edges can have.
 *
 * @param {any} node - The node.
 * @returns {string[]} The outcomes.
 */
export function outcomesFor(node) {
  switch (node?.kind) {
    case 'start':
      return ['next'];
    case 'gate':
      return ['approved', 'changes'];
    case 'agent':
      return ['next', 'pass', 'fail'];
    case 'parallel':
      return node.verify ? ['pass', 'fail', 'next'] : ['next'];
    case 'command':
      return ['pass', 'fail', 'next'];
    default:
      return [];
  }
}

/**
 * The outcomes a node's card offers as tabs to drag from: its two branches, without the ones
 * that already have an edge. An agent's pass and fail need its Pass/Fail question, which the
 * check asks for once they're drawn.
 *
 * @param {any} flow - The flow.
 * @param {any} node - The node.
 * @returns {string[]} The outcomes still free.
 */
export function freeBranches(flow, node) {
  const branches = node.kind === 'gate' ? ['approved', 'changes']
    : node.kind === 'agent' || node.kind === 'command' || (node.kind === 'parallel' && node.verify) ? ['pass', 'fail']
      : [];
  const used = new Set(flow.edges.filter((/** @type {any} */ e) => e.from === node.id).map((/** @type {any} */ e) => e.on));
  return branches.filter((outcome) => !used.has(outcome));
}

/**
 * The outcome for a new edge from a node: the first one it doesn't have yet.
 *
 * @param {any} flow - The flow.
 * @param {any} node - The source node.
 * @returns {string | null} The outcome, or null when it has them all.
 */
export function nextOutcome(flow, node) {
  const used = new Set(flow.edges.filter((/** @type {any} */ e) => e.from === node.id).map((/** @type {any} */ e) => e.on));
  return outcomesFor(node).find((outcome) => !used.has(outcome)) ?? null;
}

/**
 * An id that isn't used yet.
 *
 * @param {string[]} taken - The ids in use.
 * @param {string} base - What to start from.
 * @returns {string} The id: base, base_2, base_3…
 */
export function freeId(taken, base) {
  const clean = base.toLowerCase().replace(/[^a-z0-9_]+/g, '_').replace(/^_+|_+$/g, '').replace(/^(\d)/, 'n$1') || 'node';
  let id = clean.slice(0, 36);
  for (let n = 2; taken.includes(id); n += 1) id = `${clean.slice(0, 33)}_${n}`;
  return id;
}

/** The title a new node of each kind gets. */
const NEW_TITLES = /** @type {Record<string, string>} */ ({
  agent: 'New agent',
  parallel: 'Parallel agents',
  command: 'Run checks',
  gate: 'Your review',
  end: 'Done',
});

/**
 * A new node of a kind, at a position.
 *
 * @param {any} flow - The flow it goes in.
 * @param {string} kind - Its kind.
 * @param {{ x: number, y: number }} at - Where.
 * @returns {any} The node.
 */
export function newNode(flow, kind, at) {
  const title = NEW_TITLES[kind] ?? kind;
  const id = freeId(flow.nodes.map((/** @type {any} */ n) => n.id), kind === 'end' ? 'end' : title);
  const base = { id, kind, title, x: Math.round(at.x), y: Math.round(at.y) };
  switch (kind) {
    case 'agent':
      return { ...base, context: 'fresh', prompt: '' };
    case 'parallel':
      return { ...base, agents: [{ label: 'first', prompt: '' }, { label: 'second', prompt: '' }] };
    case 'command':
      return { ...base, run: 'npm test' };
    case 'gate':
      return { ...base, question: 'Review the work so far. Approve, or say what to change.' };
    default:
      return base;
  }
}

/**
 * A new workflow: start → one agent → end.
 *
 * @param {string} name - Its name.
 * @returns {any} The flow.
 */
export function starterFlow(name) {
  return {
    version: 2,
    name,
    description: 'What this workflow does, in a line.',
    args: [],
    nodes: [
      { id: 'start', kind: 'start', title: 'Task', x: 0, y: 0 },
      { id: 'work', kind: 'agent', title: 'Do the task', x: 0, y: 150, context: 'fresh', prompt: 'Do the task, following CLAUDE.md and the repo\'s skills.' },
      { id: 'end', kind: 'end', title: 'Done', x: 0, y: 300 },
    ],
    edges: [
      { id: 'e1', from: 'start', to: 'work', on: 'next' },
      { id: 'e2', from: 'work', to: 'end', on: 'next' },
    ],
  };
}

/**
 * The problems that belong to a node: the server names a node by its quoted title.
 *
 * @param {any} node - The node.
 * @param {string[]} problems - Every problem.
 * @returns {string[]} The node's.
 */
export function problemsOf(node, problems) {
  const name = `"${node.title || node.id}"`;
  return problems.filter((problem) => problem.startsWith(name));
}

/**
 * A spot for a new node near the one given, moved right until it covers no other node.
 *
 * @param {any} flow - The flow.
 * @param {{ x: number, y: number }} spot - Where it would go, its top left.
 * @returns {{ x: number, y: number }} Where it goes.
 */
export function freeSpot(flow, spot) {
  const at = { x: Math.round(spot.x), y: Math.round(spot.y) };
  while (flow.nodes.some((/** @type {any} */ n) => Math.abs((n.x ?? 0) - at.x) < 280 && Math.abs((n.y ?? 0) - at.y) < 110)) {
    at.x += 300;
  }
  return at;
}

/**
 * A new node of a kind below another, for "add after".
 *
 * @param {any} flow - The flow.
 * @param {any} from - The node it goes after.
 * @param {string} kind - Its kind.
 * @returns {any} The node, not yet in the flow.
 */
export function nodeAfter(flow, from, kind) {
  return newNode(flow, kind, freeSpot(flow, { x: from.x ?? 0, y: (from.y ?? 0) + 150 }));
}

/**
 * Adds a node and connects a node to it, with the first outcome that node has free.
 *
 * @param {any} flow - The flow, changed in place.
 * @param {string} fromId - The node to connect from.
 * @param {any} node - The new node.
 */
export function addAfter(flow, fromId, node) {
  const from = flow.nodes.find((/** @type {any} */ n) => n.id === fromId);
  const on = nextOutcome(flow, from);
  flow.nodes.push(node);
  if (on) flow.edges.push({ id: freeId(flow.edges.map((/** @type {any} */ e) => e.id), 'e'), from: fromId, to: node.id, on });
}

/**
 * Puts a node in the middle of an edge: the edge now ends at the node, and a new edge goes on
 * from the node to where it ended, as "next" (a review's "approved").
 *
 * @param {any} flow - The flow, changed in place.
 * @param {string} edgeId - The edge.
 * @param {any} node - The new node.
 */
export function insertOnEdge(flow, edgeId, node) {
  const edge = flow.edges.find((/** @type {any} */ e) => e.id === edgeId);
  if (!edge) return;
  const outcomes = outcomesFor(node);
  const on = outcomes.includes('next') ? 'next' : outcomes[0];
  const to = edge.to;
  flow.nodes.push(node);
  edge.to = node.id;
  if (on) flow.edges.push({ id: freeId(flow.edges.map((/** @type {any} */ e) => e.id), 'e'), from: node.id, to, on });
}

/**
 * A copy of a node, a little down and to the right, with a new id and no edges.
 *
 * @param {any} flow - The flow.
 * @param {any} node - The node.
 * @returns {any} The copy, not yet in the flow.
 */
export function copyOf(flow, node) {
  const title = `${node.title || node.id} copy`;
  const id = freeId(flow.nodes.map((/** @type {any} */ n) => n.id), title);
  return { ...structuredClone(node), id, title, ...freeSpot(flow, { x: (node.x ?? 0) + 40, y: (node.y ?? 0) + 40 }) };
}

/**
 * The skills an agent follows, in order: its skills list, or the one skill older flows name.
 * Matches skillsOf in lib/flow.js.
 *
 * @param {any} target - An agent node, or one agent of a parallel node.
 * @returns {string[]} The skill names.
 */
export function skillsOf(target) {
  if (Array.isArray(target?.skills)) return target.skills;
  return typeof target?.skill === 'string' && target.skill ? [target.skill] : [];
}

/**
 * Sets the skills an agent follows, writing the list and dropping the older single skill.
 *
 * @param {any} target - An agent node, or one agent of a parallel node, changed in place.
 * @param {string[]} skills - The skills, in order.
 */
export function setSkills(target, skills) {
  delete target.skill;
  if (skills.length) target.skills = skills;
  else delete target.skills;
}

/**
 * The card nearest a point, for a connection dropped near a card rather than on one of its
 * connection points: the one whose box is closest (0 inside it), within reach.
 *
 * @param {{ id: string, x: number, y: number, width: number, height: number }[]} boxes - The
 *   cards, in flow coordinates.
 * @param {{ x: number, y: number }} point - Where the drop was, in flow coordinates.
 * @param {number} reach - How far from a card a drop still counts, in flow units.
 * @returns {string | null} The nearest card's id, or null when none is within reach.
 */
export function nearestBox(boxes, point, reach) {
  let best = null;
  let bestDistance = reach;
  for (const box of boxes) {
    const dx = Math.max(box.x - point.x, 0, point.x - (box.x + box.width));
    const dy = Math.max(box.y - point.y, 0, point.y - (box.y + box.height));
    const distance = Math.hypot(dx, dy);
    if (distance <= bestDistance) {
      best = box.id;
      bestDistance = distance;
    }
  }
  return best;
}

/**
 * The connection point of a card nearest a point: the middle of the side that faces it.
 *
 * @param {{ x: number, y: number, width: number, height: number }} box - The card.
 * @param {{ x: number, y: number }} point - Where the connection comes from.
 * @returns {{ x: number, y: number, side: 'top' | 'right' | 'bottom' | 'left' }} The point.
 */
export function nearestSide(box, point) {
  const sides = /** @type {const} */ ([
    { side: 'top', x: box.x + box.width / 2, y: box.y },
    { side: 'right', x: box.x + box.width, y: box.y + box.height / 2 },
    { side: 'bottom', x: box.x + box.width / 2, y: box.y + box.height },
    { side: 'left', x: box.x, y: box.y + box.height / 2 },
  ]);
  return sides.reduce((best, each) => (
    Math.hypot(each.x - point.x, each.y - point.y) < Math.hypot(best.x - point.x, best.y - point.y) ? each : best
  ));
}
