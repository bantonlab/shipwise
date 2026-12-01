/**
 * Reads the run records the shipwise skill writes, for the page's Runs view. Read only.
 *
 * Claude writes each run to .shipwise/runs/<id>/run.json (gitignored) as it conducts
 * it, in the shape templates/commands/shipwise/run-record.md describes. Claude writes it by
 * hand, so every field is read leniently: a missing one gets its default, and a record without
 * the flow it ran (`snapshot`) is shown against the flow's file as it is now.
 */
import fs from 'node:fs';
import path from 'node:path';
import { RUNS_DIR, readFlow } from './flow.js';

const RUN_ID = /^[a-z0-9][a-z0-9_-]{0,100}$/;

const STATUSES = ['running', 'waiting', 'stuck', 'done', 'stopped'];

/**
 * One node's turn in a run.
 *
 * @typedef {object} Step
 * @property {string} node - The node's id.
 * @property {string} kind - Its kind.
 * @property {string} title - Its title.
 * @property {'running' | 'done'} status - Whether it's finished.
 * @property {string} started - When it started, as an ISO date.
 * @property {string} [ended] - When it finished.
 * @property {string} [outcome] - next, pass, fail, approved, changes or skipped.
 * @property {any} [output] - What it returned.
 * @property {string} [agentId] - The agent that did it, for agent nodes.
 * @property {'fresh' | 'continue'} [mode] - Whether that agent was new.
 */

/**
 * A run of a flow.
 *
 * @typedef {object} Run
 * @property {string} id - Its id.
 * @property {string} flow - The flow's name.
 * @property {import('./flow.js').Flow} snapshot - The flow it ran.
 * @property {string} task - The task it runs on.
 * @property {Record<string, string>} args - Its args.
 * @property {'running' | 'waiting' | 'stuck' | 'done' | 'stopped'} status - waiting is at a
 *   gate; stuck needs the person to pick where to go.
 * @property {string} session - The Claude Code session conducting it, if known.
 * @property {string} started - When it started.
 * @property {string} updated - When it last changed.
 * @property {string | null} current - The node it's at.
 * @property {string} message - Why it's stuck or stopped, or how it ended.
 * @property {Step[]} steps - Each node's turn, in order.
 * @property {Record<string, any>} outputs - Each node's latest output.
 * @property {Record<string, string>} agents - The agent that last did each agent node.
 * @property {Record<string, number>} taken - How many times each edge was taken.
 */

/**
 * The repo's runs, newest first. A record that can't be read is left out.
 *
 * @param {string} root - The repo root.
 * @returns {Run[]} The runs.
 */
export function listShipwiseRuns(root) {
  return entries(path.join(root, RUNS_DIR))
    .filter((id) => RUN_ID.test(id))
    .map((id) => {
      try {
        return readRun(root, id);
      } catch {
        return null;
      }
    })
    .filter((run) => run !== null)
    .sort((a, b) => b.started.localeCompare(a.started));
}

/**
 * A run from its file, with defaults for whatever it leaves out.
 *
 * @param {string} root - The repo root.
 * @param {string} runId - The run.
 * @returns {Run} The run.
 * @throws {Error} When there's no such run, or its file isn't JSON.
 */
export function readRun(root, runId) {
  if (!RUN_ID.test(runId)) throw new Error(`not a run id: ${runId}`);
  const file = path.join(root, RUNS_DIR, runId, 'run.json');
  if (!fs.existsSync(file)) throw new Error(`no run ${runId}`);
  const raw = JSON.parse(fs.readFileSync(file, 'utf8'));
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new Error(`run ${runId} isn't a run record`);

  const flow = text(raw.flow);
  const started = text(raw.started);
  return {
    id: runId,
    flow,
    snapshot: isFlow(raw.snapshot) ? raw.snapshot : flowNow(root, flow),
    task: text(raw.task),
    args: object(raw.args),
    status: STATUSES.includes(raw.status) ? raw.status : 'running',
    session: text(raw.session),
    started,
    updated: text(raw.updated) || started,
    current: typeof raw.current === 'string' ? raw.current : null,
    message: text(raw.message),
    steps: Array.isArray(raw.steps) ? raw.steps.filter((/** @type {unknown} */ step) => step && typeof step === 'object') : [],
    outputs: object(raw.outputs),
    agents: object(raw.agents),
    taken: object(raw.taken),
  };
}

/**
 * The flow a run names, as its file is now; an empty flow when it's gone.
 *
 * @param {string} root - The repo root.
 * @param {string} name - The flow's name.
 * @returns {any} The flow.
 */
function flowNow(root, name) {
  try {
    const flow = readFlow(root, name);
    if (isFlow(flow)) return flow;
  } catch {
    // deleted or renamed since
  }

  return { version: 2, name, description: '', nodes: [], edges: [] };
}

/**
 * Whether a value has a flow's nodes and edges.
 *
 * @param {any} value - The value.
 * @returns {boolean} True when it does.
 */
function isFlow(value) {
  return Boolean(value) && Array.isArray(value.nodes) && Array.isArray(value.edges);
}

/**
 * A value as text.
 *
 * @param {unknown} value - The value.
 * @returns {string} It, when it's a string, else empty.
 */
function text(value) {
  return typeof value === 'string' ? value : '';
}

/**
 * A value as a plain object.
 *
 * @param {unknown} value - The value.
 * @returns {Record<string, any>} It, when it's a plain object, else an empty one.
 */
function object(value) {
  return value && typeof value === 'object' && !Array.isArray(value) ? /** @type {Record<string, any>} */ (value) : {};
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
