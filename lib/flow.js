/**
 * The workflow graph ("flow"): what the canvas draws and saves, and the checks it uses. Claude
 * runs a flow by following the shipwise skill (templates/SKILL.md), which reads the same file.
 *
 * A flow lives in .shipwise/workflows/<name>.json, committed with the repo. It's a
 * graph of nodes joined by edges:
 *
 * - start: where a run begins. It holds nothing; the task arrives with /shipwise.
 * - agent: one Claude agent. Its context is one of
 *     fresh    a new agent that gets the task and this node's prompt
 *     handoff  a new agent that gets the task, a brief built from earlier nodes' outputs
 *              ("look at commit {{build.commit}}"), and the prompt
 *     continue the same agent as an earlier node, with everything it already knows
 *   It returns a summary and the output fields the node declares. With `decides`, it also
 *   answers a yes/no question, and the run takes its pass or fail edge.
 * - parallel: several fresh agents at once, optionally with skeptics who vote on each
 *   finding. Passes when no finding survives.
 * - command: a shell command, such as the tests. Passes when it exits 0.
 * - gate: a question for the person running it, who approves or asks for changes.
 * - end: where a run finishes.
 *
 * An edge says when it's taken: next (always), pass, fail, approved or changes. An edge with
 * `max` can be taken that many times in a run; one more stops the run as stuck, for the person
 * to decide.
 *
 * Prompts take placeholders: {{task}}, {{args.<name>}}, {{<node id>}} for a node's whole
 * output, and {{<node id>.<field>}} for one field, such as {{commit.hash}} or
 * {{review.feedback}}.
 */
import fs from 'node:fs';
import path from 'node:path';
import { MODEL, readConfig } from './config.js';

/** The flow format's version. */
export const FLOW_VERSION = 2;

/** Where flows live, relative to the repo root. */
export const FLOWS_DIR = '.shipwise/workflows';

/**
 * Where runs are kept, relative to the repo root. Gitignored. Outside .claude/, because Claude
 * Code asks before every write there, and Claude writes a run's record after every step.
 */
export const RUNS_DIR = '.shipwise/runs';

/**
 * How to run shipwise without installing it. When it's on npm, this becomes `npx -y shipwise`
 * (and the same in templates/, the README and docs/).
 */
export const NPX = 'npx -y github:bantonlab/shipwise';

/** Each node kind, with what it does. */
export const NODE_KINDS = {
  start: 'Where a run begins, with the task /shipwise was given.',
  agent: 'One Claude agent: fresh, with a handoff brief, or continuing an earlier agent.',
  parallel: 'Several fresh agents at once, optionally with skeptics voting on each finding.',
  command: 'A shell command, such as the tests. Passes when it exits 0.',
  gate: 'A question for you: approve, or ask for changes.',
  end: 'Where the run finishes.',
};

/** The context an agent node can start from. */
export const CONTEXT_MODES = ['fresh', 'handoff', 'continue'];

/** The output field types, as JSON Schema. */
export const OUTPUT_TYPES = /** @type {Record<string, object>} */ ({
  text: { type: 'string' },
  number: { type: 'number' },
  'yes/no': { type: 'boolean' },
  'list of text': { type: 'array', items: { type: 'string' } },
  'list of objects': { type: 'array', items: { type: 'object' } },
});

/** The outcomes each node kind can have, which name the edges leaving it. */
export const OUTCOMES = /** @type {Record<string, string[]>} */ ({
  start: ['next'],
  agent: ['next', 'pass', 'fail'],
  parallel: ['next', 'pass', 'fail'],
  command: ['next', 'pass', 'fail'],
  gate: ['approved', 'changes'],
  end: [],
});

export const EFFORTS = ['low', 'medium', 'high', 'xhigh', 'max'];

const ID = /^[a-z][a-z0-9_]{0,39}$/;
const FIELD = /^[a-z][a-zA-Z0-9_]{0,39}$/;
/** A skill's name: a folder name, or an installed plugin's pack:name. */
const SKILL = /^[a-zA-Z0-9][\w.-]{0,63}(:[a-zA-Z0-9][\w.-]{0,63})?$/;
const NAME = /^[a-z0-9][a-z0-9_-]{0,63}$/;
const PLACEHOLDER = /\{\{\s*([^{}]*?)\s*\}\}/g;
/** Output fields every agent returns, which a node can't declare itself. */
const BUILT_IN_FIELDS = ['summary', 'passed', 'feedback'];

/**
 * One output field an agent must fill.
 *
 * @typedef {object} OutputField
 * @property {string} name - Its name, used as {{node.name}}.
 * @property {string} [type] - One of OUTPUT_TYPES; text when left out.
 * @property {string} [description] - What goes in it.
 */

/**
 * One agent of a parallel node.
 *
 * @typedef {object} ParallelAgent
 * @property {string} label - Its name in the progress view.
 * @property {string} prompt - What it does.
 * @property {string[]} [skills] - Skills it follows, in order (see skillsOf).
 * @property {string} [skill] - The older way to name one skill; still read.
 */

/**
 * A node of a flow. Which fields apply depends on its kind.
 *
 * @typedef {object} FlowNode
 * @property {string} id - Its id: lowercase letters, digits and _, used in placeholders.
 * @property {'start' | 'agent' | 'parallel' | 'command' | 'gate' | 'end'} kind - What it is.
 * @property {string} [title] - Its name on the canvas.
 * @property {number} [x] - Its position on the canvas.
 * @property {number} [y] - Its position on the canvas.
 * @property {string} [prompt] - agent: what it does.
 * @property {string[]} [skills] - agent: skills it follows, in order: the repo's copy in
 *   .agents/skills/, or an installed one by name.
 * @property {string} [skill] - agent: the older way to name one skill; still read.
 * @property {'fresh' | 'handoff' | 'continue'} [context] - agent: what it starts from.
 * @property {string} [brief] - agent with handoff, parallel: what it's handed from earlier nodes.
 * @property {string} [from] - agent with continue: the earlier agent node it continues.
 * @property {string} [decides] - agent: a yes/no question; yes takes the pass edge.
 * @property {OutputField[]} [outputs] - agent, parallel: fields each agent must fill.
 * @property {string} [model] - agent, parallel: a model other than the session's.
 * @property {string} [effort] - agent, parallel: a reasoning effort other than the session's.
 * @property {ParallelAgent[]} [agents] - parallel: the agents.
 * @property {{ field: string, votes: number, prompt: string }} [verify] - parallel: skeptics
 *   vote on each item of every agent's `field` list; an item stays when most uphold it.
 * @property {string} [run] - command: the shell command.
 * @property {string} [question] - gate: what to ask.
 */

/**
 * An edge between two nodes.
 *
 * @typedef {object} FlowEdge
 * @property {string} id - Its id.
 * @property {string} from - The node it leaves.
 * @property {string} to - The node it enters.
 * @property {'next' | 'pass' | 'fail' | 'approved' | 'changes'} on - When it's taken.
 * @property {number} [max] - How many times a run may take it.
 */

/**
 * A flow.
 *
 * @typedef {object} Flow
 * @property {number} version - FLOW_VERSION.
 * @property {string} name - Its name, as /shipwise is given it.
 * @property {string} description - What it does, in a line.
 * @property {string} [whenToUse] - When to pick it.
 * @property {{ name: string, description?: string, default?: string }[]} [args] - What it
 *   takes besides the task, as key=value.
 * @property {FlowNode[]} nodes - Its nodes.
 * @property {FlowEdge[]} edges - Its edges.
 */

// ---------------------------------------------------------------------------------------------
// Checks

/**
 * What's wrong with a flow, for the canvas to show and for saving and running to refuse.
 *
 * @param {any} flow - The flow, as parsed.
 * @param {object} [opts] - What the repo allows.
 * @param {string[]} [opts.models] - The repo's models; a node naming another is a warning.
 * @returns {{ errors: string[], warnings: string[] }} Problems that stop it running, and ones
 *   that don't.
 */
export function checkFlow(flow, opts = {}) {
  /** @type {string[]} */
  const errors = [];
  /** @type {string[]} */
  const warnings = [];
  if (!flow || typeof flow !== 'object') return { errors: ['not a flow'], warnings };

  if (!NAME.test(String(flow.name))) errors.push('name: lowercase letters, digits, - and _');
  if (!isText(flow.description)) errors.push('a description is needed');

  const nodes = list(flow.nodes);
  const edges = list(flow.edges);
  /** @type {Map<string, any>} */
  const byId = new Map();
  for (const node of nodes) {
    const name = nodeName(node);
    if (!ID.test(String(node?.id))) errors.push(`${name}: the id is lowercase letters, digits and _`);
    else if (byId.has(node.id)) errors.push(`${name}: two nodes have this id`);
    else if (['task', 'args'].includes(node.id)) errors.push(`${name}: "${node.id}" is reserved`);
    else byId.set(node.id, node);
    if (!Object.hasOwn(OUTCOMES, node?.kind)) errors.push(`${name}: unknown kind "${node?.kind}"`);
  }

  const starts = nodes.filter((node) => node?.kind === 'start');
  if (starts.length !== 1) errors.push('a flow has exactly one start node');
  if (!nodes.some((node) => node?.kind === 'end')) errors.push('a flow needs an end node');

  checkEdges(edges, byId, errors);
  for (const node of byId.values()) checkNode(node, flow, byId, edges, errors, warnings);
  const models = opts.models ?? [];
  for (const node of byId.values()) {
    if (models.length && typeof node.model === 'string' && MODEL.test(node.model) && !models.includes(node.model)) {
      warnings.push(`${nodeName(node)}: model "${node.model}" isn't in this repo's models (${models.join(', ')}), `
        + 'from .shipwise/config.json');
    }
  }

  // every node can be reached from the start
  const reached = reachable(starts[0]?.id, edges);
  for (const node of byId.values()) {
    if (!reached.has(node.id)) warnings.push(`${nodeName(node)} can't be reached from the start`);
  }

  return { errors, warnings };
}

/**
 * Checks the edges: they join real nodes, with an outcome the source can have, at most one
 * edge per outcome.
 *
 * @param {any[]} edges - The edges.
 * @param {Map<string, any>} byId - The nodes, by id.
 * @param {string[]} errors - Collects errors.
 */
function checkEdges(edges, byId, errors) {
  const seen = new Set();
  for (const edge of edges) {
    const source = byId.get(edge?.from);
    if (!source || !byId.has(edge?.to)) {
      errors.push(`an edge joins a node that isn't there (${edge?.from} → ${edge?.to})`);
      continue;
    }
    const outcomes = OUTCOMES[source.kind] ?? [];
    if (!outcomes.includes(edge.on)) {
      errors.push(`${nodeName(source)}: a ${source.kind} node can't have a "${edge.on}" edge`);
    }
    const key = `${edge.from}/${edge.on}`;
    if (seen.has(key)) errors.push(`${nodeName(source)} has two "${edge.on}" edges`);
    seen.add(key);
    if (edge.max !== undefined && !(Number.isInteger(edge.max) && edge.max >= 1 && edge.max <= 20)) {
      errors.push(`${nodeName(source)}: a "${edge.on}" edge's max is 1 to 20`);
    }
  }
}

/**
 * Checks one node's own fields and its way out.
 *
 * @param {any} node - The node.
 * @param {any} flow - The flow.
 * @param {Map<string, any>} byId - The nodes, by id.
 * @param {any[]} edges - The edges.
 * @param {string[]} errors - Collects errors.
 * @param {string[]} warnings - Collects warnings.
 */
function checkNode(node, flow, byId, edges, errors, warnings) {
  const name = nodeName(node);
  const out = edges.filter((edge) => edge?.from === node.id).map((edge) => edge.on);
  /**
   * Records the problems with a text's placeholders.
   *
   * @param {unknown} text - The text.
   * @param {string} what - Which of the node's texts it is, for messages.
   */
  const placeholders = (text, what) => {
    for (const problem of checkPlaceholders(text, flow, byId)) errors.push(`${name}, ${what}: ${problem}`);
  };

  switch (node.kind) {
    case 'start':
      if (!out.includes('next')) errors.push(`${name} needs a next edge`);
      break;
    case 'agent': {
      if (!isText(node.prompt)) errors.push(`${name}: the prompt is empty`);
      placeholders(node.prompt, 'prompt');
      const context = node.context ?? 'fresh';
      if (!CONTEXT_MODES.includes(context)) errors.push(`${name}: unknown context "${context}"`);
      if (context === 'handoff') {
        if (!isText(node.brief)) errors.push(`${name}: a handoff needs a brief`);
        placeholders(node.brief, 'brief');
      }
      if (context === 'continue') {
        const from = byId.get(node.from);
        if (!from || from.kind !== 'agent') errors.push(`${name}: pick the agent node it continues`);
        else if (from.id === node.id) errors.push(`${name} can't continue itself`);
      }
      checkOptions(node, name, errors);
      checkOutputs(node.outputs, name, errors);
      checkWayOut(node, out, Boolean(node.decides), name, errors);
      break;
    }
    case 'parallel': {
      const agents = list(node.agents);
      if (!agents.length) errors.push(`${name}: add at least one agent`);
      agents.forEach((agent, index) => {
        if (!isText(agent?.prompt)) errors.push(`${name}: agent ${index + 1}'s prompt is empty`);
        checkSkills(agent, `${name}: agent ${index + 1}'s`, errors);
        placeholders(agent?.prompt, `agent ${index + 1}`);
      });
      if (node.brief !== undefined) placeholders(node.brief, 'brief');
      checkOptions(node, name, errors);
      checkOutputs(node.outputs, name, errors);
      if (node.verify) {
        const field = list(node.outputs).find((each) => each?.name === node.verify.field);
        if (!field || field.type !== 'list of objects' && field.type !== 'list of text') {
          errors.push(`${name}: skeptics vote on a list output field; pick one`);
        }
        if (!(Number.isInteger(node.verify.votes) && node.verify.votes >= 1 && node.verify.votes <= 9)) {
          errors.push(`${name}: 1 to 9 skeptics`);
        }
        if (!isText(node.verify.prompt)) errors.push(`${name}: the skeptics' prompt is empty`);
        placeholders(node.verify.prompt, 'skeptics\' prompt');
      }
      checkWayOut(node, out, Boolean(node.verify), name, errors);
      break;
    }
    case 'command':
      if (!isText(node.run)) errors.push(`${name}: the command is empty`);
      checkWayOut(node, out, true, name, errors);
      break;
    case 'gate':
      if (!isText(node.question)) errors.push(`${name}: the question is empty`);
      placeholders(node.question, 'question');
      if (!out.includes('approved')) errors.push(`${name} needs an approved edge`);
      if (!out.includes('changes')) warnings.push(`${name} has no changes edge, so asking for changes stops the run`);
      break;
    default:
      break;
  }
}

/**
 * Checks that a node that decides has a pass and a fail edge (or a next edge for either), and
 * that one that doesn't has a next edge.
 *
 * @param {any} node - The node.
 * @param {string[]} out - The outcomes of its edges.
 * @param {boolean} decides - Whether it passes or fails.
 * @param {string} name - Its name, for messages.
 * @param {string[]} errors - Collects errors.
 */
function checkWayOut(node, out, decides, name, errors) {
  if (decides) {
    /**
     * Whether an outcome has somewhere to go.
     *
     * @param {string} outcome - The outcome.
     * @returns {boolean} True when an edge takes it.
     */
    const covered = (outcome) => out.includes(outcome) || out.includes('next');
    if (!covered('pass') || !covered('fail')) errors.push(`${name} needs a next edge, or a pass and a fail edge`);
  } else if (!out.includes('next')) {
    errors.push(`${name} needs a next edge`);
  }
  if (!decides && (out.includes('pass') || out.includes('fail'))) {
    const why = node.kind === 'parallel' ? 'add skeptics' : 'fill in its Pass/Fail question';
    errors.push(`${name} has pass/fail edges but nothing decides them: ${why}`);
  }
}

/**
 * The skills an agent follows, in order: its skills list, or the one skill older flows name.
 *
 * @param {any} target - An agent node, or one agent of a parallel node.
 * @returns {string[]} The skill names.
 */
export function skillsOf(target) {
  if (Array.isArray(target?.skills)) return target.skills;
  return typeof target?.skill === 'string' && target.skill ? [target.skill] : [];
}

/**
 * Checks the skills an agent follows: a list of distinct skill names, and not both the list and
 * the older single skill.
 *
 * @param {any} target - An agent node, or one agent of a parallel node.
 * @param {string} name - Its name, for messages.
 * @param {string[]} errors - Collects errors.
 */
function checkSkills(target, name, errors) {
  if (target?.skills !== undefined && target?.skill !== undefined) {
    errors.push(`${name} skills: use the skills list only, not skill too`);
  }
  if (target?.skills !== undefined && !Array.isArray(target.skills)) errors.push(`${name} skills: a list of skill names`);
  const names = skillsOf(target);
  for (const skill of names) {
    if (typeof skill !== 'string' || !SKILL.test(skill)) errors.push(`${name} skills: "${skill}" isn't a skill name`);
  }
  if (new Set(names).size !== names.length) errors.push(`${name} skills: a skill is listed twice`);
}

/**
 * Checks an agent node's model, effort and skills.
 *
 * @param {any} node - The node.
 * @param {string} name - Its name, for messages.
 * @param {string[]} errors - Collects errors.
 */
function checkOptions(node, name, errors) {
  checkSkills(node, name, errors);
  if (node.model !== undefined && (typeof node.model !== 'string' || !MODEL.test(node.model))) {
    errors.push(`${name}: the model is a name such as opus or gemini-3-pro`);
  }
  if (node.effort && !EFFORTS.includes(node.effort)) errors.push(`${name}: effort is one of ${EFFORTS.join(', ')}`);
}

/**
 * Checks a node's output fields.
 *
 * @param {unknown} outputs - The fields.
 * @param {string} name - The node's name, for messages.
 * @param {string[]} errors - Collects errors.
 */
function checkOutputs(outputs, name, errors) {
  const seen = new Set();
  for (const field of list(outputs)) {
    if (!FIELD.test(String(field?.name))) errors.push(`${name}: output "${field?.name}" is letters, digits and _`);
    else if (BUILT_IN_FIELDS.includes(field.name)) errors.push(`${name}: "${field.name}" is always there; don't add it`);
    else if (seen.has(field.name)) errors.push(`${name}: output "${field.name}" is listed twice`);
    seen.add(field?.name);
    if (field?.type !== undefined && !Object.hasOwn(OUTPUT_TYPES, field.type)) {
      errors.push(`${name}: output "${field?.name}"'s type is one of ${Object.keys(OUTPUT_TYPES).join(', ')}`);
    }
  }
}

/**
 * What's wrong with the placeholders in a text.
 *
 * @param {unknown} text - The text.
 * @param {any} flow - The flow.
 * @param {Map<string, any>} byId - The nodes, by id.
 * @returns {string[]} The problems.
 */
function checkPlaceholders(text, flow, byId) {
  if (typeof text !== 'string') return [];
  /** @type {string[]} */
  const problems = [];
  const args = new Set(list(flow.args).map((arg) => arg?.name));

  for (const match of text.matchAll(PLACEHOLDER)) {
    const [root, field, ...rest] = match[1].split('.');
    if (root === 'task' && field === undefined) continue;
    if (root === 'args' && args.has(field) && !rest.length) continue;
    const node = byId.get(root);
    if (node && !rest.length && (field === undefined || fieldsOf(node).includes(field))) continue;

    problems.push(node
      ? `{{${match[1]}}}: ${node.id} returns ${fieldsOf(node).join(', ') || 'nothing'}`
      : `{{${match[1]}}} isn't task, args.<name> or a node`);
  }

  return problems;
}

/**
 * The output fields a node's placeholders can name.
 *
 * @param {any} node - The node.
 * @returns {string[]} The field names.
 */
export function fieldsOf(node) {
  switch (node?.kind) {
    case 'agent':
      return ['summary', ...(node.decides ? ['passed'] : []), ...list(node.outputs).map((field) => field.name)];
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
 * The ids of the nodes a start node leads to.
 *
 * @param {string | undefined} start - The start node's id.
 * @param {any[]} edges - The edges.
 * @returns {Set<string>} The ids, including the start.
 */
function reachable(start, edges) {
  const seen = new Set();
  const queue = start ? [start] : [];
  while (queue.length) {
    const id = /** @type {string} */ (queue.shift());
    if (seen.has(id)) continue;
    seen.add(id);
    for (const edge of edges) if (edge?.from === id) queue.push(edge.to);
  }

  return seen;
}

// ---------------------------------------------------------------------------------------------
// Flows on disk

/**
 * The repo's flows.
 *
 * @param {string} root - The repo root.
 * @returns {{ name: string, description: string, errors: number }[]} Each flow, by name.
 */
export function listFlows(root) {
  const { models } = readConfig(root);
  return entries(path.join(root, FLOWS_DIR))
    .filter((file) => file.endsWith('.json') && NAME.test(file.slice(0, -5)))
    .sort()
    .map((file) => {
      const name = file.slice(0, -5);
      try {
        const flow = readFlow(root, name);
        return { name, description: String(flow.description ?? ''), errors: checkFlow(flow, { models }).errors.length };
      } catch {
        return { name, description: 'This file isn\'t valid JSON.', errors: 1 };
      }
    });
}

/**
 * A flow from its file.
 *
 * @param {string} root - The repo root.
 * @param {string} name - Its name.
 * @returns {any} The flow, as parsed.
 * @throws {Error} When the name isn't valid or there's no such flow.
 */
export function readFlow(root, name) {
  return JSON.parse(fs.readFileSync(flowPath(root, name), 'utf8'));
}

/**
 * Saves a flow, even one with errors (a draft); the shipwise skill refuses to run one.
 *
 * @param {string} root - The repo root.
 * @param {string} name - Its name, which must match flow.name.
 * @param {any} flow - The flow.
 * @returns {{ errors: string[], warnings: string[] }} What checkFlow found.
 * @throws {Error} When the name is wrong.
 */
export function saveFlow(root, name, flow) {
  if (!flow || typeof flow !== 'object' || flow.name !== name) {
    throw new Error('the flow\'s name must match its file name');
  }
  const file = flowPath(root, name);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, `${JSON.stringify(flow, null, 2)}\n`);

  return checkFlow(flow, { models: readConfig(root).models });
}

/**
 * Deletes a flow.
 *
 * @param {string} root - The repo root.
 * @param {string} name - Its name.
 */
export function deleteFlow(root, name) {
  fs.rmSync(flowPath(root, name), { force: true });
}

/**
 * A flow's file.
 *
 * @param {string} root - The repo root.
 * @param {string} name - Its name.
 * @returns {string} The path.
 * @throws {Error} When the name isn't valid.
 */
function flowPath(root, name) {
  if (!NAME.test(name)) throw new Error('a workflow name is lowercase letters, digits, - and _');
  return path.join(root, FLOWS_DIR, `${name}.json`);
}

/**
 * A folder's entries.
 *
 * @param {string} dir - The folder.
 * @returns {string[]} Its entry names, or none when it can't be read.
 */
function entries(dir) {
  try {
    return fs.readdirSync(dir);
  } catch {
    return [];
  }
}

// ---------------------------------------------------------------------------------------------
// Helpers

/**
 * A node's name in messages: its title, else its id.
 *
 * @param {any} node - The node.
 * @returns {string} The name, quoted.
 */
function nodeName(node) {
  return `"${node?.title || node?.id || '?'}"`;
}

/**
 * Whether a value is text with something in it.
 *
 * @param {unknown} value - The value.
 * @returns {value is string} True for a non-blank string.
 */
function isText(value) {
  return typeof value === 'string' && value.trim() !== '';
}

/**
 * A value as an array.
 *
 * @param {unknown} value - The value.
 * @returns {any[]} The value when it's an array, else none.
 */
function list(value) {
  return Array.isArray(value) ? value : [];
}
