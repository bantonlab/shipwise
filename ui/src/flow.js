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
 * The placeholders a node's texts can use: the task, the args, and earlier nodes' fields.
 *
 * @param {any} flow - The flow.
 * @param {string} id - The node.
 * @returns {{ group: string, items: string[] }[]} The placeholders, grouped.
 */
export function placeholdersFor(flow, id) {
  const groups = [{ group: 'Run', items: ['task', ...(flow.args ?? []).map((/** @type {any} */ a) => `args.${a.name}`)] }];
  for (const node of upstream(flow, id)) {
    const fields = fieldsOf(node);
    if (fields.length) groups.push({ group: node.title || node.id, items: fields.map((field) => `${node.id}.${field}`) });
  }

  return groups;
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
      return node.decides ? ['pass', 'fail', 'next'] : ['next'];
    case 'parallel':
      return node.verify ? ['pass', 'fail', 'next'] : ['next'];
    case 'command':
      return ['pass', 'fail', 'next'];
    default:
      return [];
  }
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
