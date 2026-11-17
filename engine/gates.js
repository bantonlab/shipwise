// @ts-check
/**
 * What a person can do while a run waits on them: approve, request changes, or pick one of a
 * gate's choices. One implementation behind `sgb approve|changes|choose|qa|new` and the
 * dashboard's gate nodes.
 * Each action returns the lines the CLI prints; failures throw SgbError.
 *
 * A run waits in two situations (see engine/factory.sh):
 *   - at a gate step
 *   - after an outcome the workflow has no arrow for ("stuck")
 * Either way the decision goes in the run folder's raw/decision.json, `{ node, outcome, note }`:
 * approved | changes | one of its choices at a gate, pass | retry when stuck. The waiting engine reads it and removes
 * it; if no engine is running, the next `sgb run` picks it up. A note from "request changes"
 * becomes a checkbox at the end of the task's section in tasks.md, and the engine passes it to
 * the next step as feedback.
 */
import fs from 'node:fs';
import path from 'node:path';
import { SgbError, isInstalled, taskFile } from './paths.js';
import { readState } from './state.js';
import { addTask, addTaskNote, findTask, sectionWorkflow } from './tasks.js';
import { loadWorkflow } from './workflow.js';

/** @typedef {import('./paths.js').Task} Task */
/** @typedef {import('./workflow.js').Step} Step */

const DECISION = path.join('raw', 'decision.json');

/** The workflow a task runs: the one its run started with, else its `Workflow:` line. @param {Task} task */
export function taskWorkflowName(task) {
  const state = readState(task.abs);
  if (state?.workflow) return state.workflow;
  return sectionWorkflow(findTask(task.root, task.user, task.number)?.text ?? '');
}

/** The decision recorded for a step and not yet taken by the engine. @param {Task} task @param {string} node */
export function pendingDecision(task, node) {
  try {
    const d = JSON.parse(fs.readFileSync(path.join(task.abs, DECISION), 'utf8'));
    return d?.node === node && typeof d.outcome === 'string' ? /** @type {string} */ (d.outcome) : null;
  } catch {
    return null;
  }
}

/**
 * Where a task is: its workflow, current step, and whether it waits on a person.
 * Before the first run, a task is at its workflow's start step.
 * @param {Task} task
 */
export function taskPosition(task) {
  const state = readState(task.abs);
  const name = taskWorkflowName(task);
  const { workflow } = loadWorkflow(task.root, name);
  const nodeId = state?.node ?? workflow.start;
  const step = workflow.nodes.find((n) => n.id === nodeId) ?? null;
  /** @type {'gate' | 'stuck' | null} */
  let waiting = null;
  if (pendingDecision(task, nodeId)) waiting = null;
  else if (state?.waiting_kind === 'stuck') waiting = 'stuck';
  // a gate waits once the engine says so (it may still skip it); before any run, a start gate waits
  else if (step?.type === 'gate' && (!state || state.waiting_kind === 'gate')) waiting = 'gate';
  const canChange = waiting === 'stuck' || (waiting === 'gate' && workflow.edges.some((e) => e.from === nodeId && e.on === 'changes'));
  return { state, workflowName: name, workflow, nodeId, step, waiting, canChange, reason: state?.waiting_on ?? null };
}

/** @param {Task} task @param {string} node @param {string} outcome approved | changes | a gate's choice | pass | retry @param {string} [note] */
function decide(task, node, outcome, note) {
  const file = taskFile(task, DECISION);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, `${JSON.stringify({ node, outcome, ...(note ? { note } : {}), at: new Date().toISOString() })}\n`);
}

/** @param {Task} task */
const label = (task) => `Task ${task.number}`;

/** @param {ReturnType<typeof taskPosition>} pos @param {Task} task */
function notWaiting(pos, task) {
  const where = pos.step?.title ?? pos.nodeId;
  return new SgbError(`${label(task)} isn't waiting on you (step: ${where}). Run sgb run ${task.number}`, 409);
}

/** `sgb approve`: approve the gate, or continue a stuck step as passed. @param {Task} task */
export function approve(task) {
  const pos = taskPosition(task);
  const where = pos.step?.title ?? pos.nodeId;
  if (pos.waiting === 'stuck') {
    decide(task, pos.nodeId, 'pass');
    return { kind: 'stuck', lines: [`${label(task)}, ${where}: continuing as passed.`] };
  }
  if (pos.waiting === 'gate') {
    decide(task, pos.nodeId, 'approved');
    return { kind: 'gate', lines: [`${label(task)}, ${where}: approved.`] };
  }
  throw notWaiting(pos, task);
}

/**
 * `sgb changes`: send the gate back (or run a stuck step again). The note becomes a checkbox at the
 * end of the task's section in tasks.md, which the builder works through.
 * @param {Task} task @param {string} note
 */
export function requestChanges(task, note) {
  if (!note) throw new SgbError('give a note describing the change');
  const pos = taskPosition(task);
  const where = pos.step?.title ?? pos.nodeId;
  if (pos.waiting === 'gate' && !pos.canChange) {
    throw new SgbError(`${where} only takes approval (the workflow has no "changes" arrow from it).`, 409);
  }
  if (!pos.waiting) throw notWaiting(pos, task);
  const file = addTaskNote(task.root, task.user, task.number, note);
  if (pos.waiting === 'stuck') {
    decide(task, pos.nodeId, 'retry', note);
    return { kind: 'stuck', lines: [`Added the note to ${label(task)} in ${file}; ${where} runs again.`] };
  }
  decide(task, pos.nodeId, 'changes', note);
  return { kind: 'gate', lines: [`Changes requested at ${where}; the note is a task under ${label(task)} in ${file}.`] };
}

/**
 * `sgb choose`: pick one of the choices a gate offers (its `choices`). A note goes to the next
 * step as feedback; unlike "request changes", it isn't added to the task.
 * @param {Task} task @param {string} choice @param {string} [note]
 */
export function choose(task, choice, note) {
  const pos = taskPosition(task);
  const where = pos.step?.title ?? pos.nodeId;
  if (pos.waiting !== 'gate') throw notWaiting(pos, task);
  const choices = Object.keys(pos.step?.choices ?? {});
  if (!choices.includes(choice)) {
    const can = choices.length ? `its choices are ${choices.join(', ')}` : 'it has no choices';
    throw new SgbError(`${where} doesn't offer "${choice}": ${can} (or approve, or request changes).`, 400);
  }
  decide(task, pos.nodeId, choice, note);
  return { kind: 'gate', lines: [`${label(task)}, ${where}: ${choice}.`] };
}

/** `sgb qa`: request changes with the note tagged [qa]. @param {Task} task @param {string} issue */
export function addQaIssue(task, issue) {
  if (!issue) throw new SgbError('describe the issue: what is wrong, where, and what you expected');
  return requestChanges(task, `[qa] ${issue}`);
}

/**
 * `sgb new`: add a task at the top of the user's tasks.md (older tasks move to the archive).
 * @param {string} root @param {string} user @param {{ title?: string, workflow?: string }} [opts]
 */
export function newTask(root, user, opts = {}) {
  if (!isInstalled(root)) throw new SgbError('sgb-orchestrator isn\'t installed here. Run sgb init first.', 409);
  if (opts.workflow) loadWorkflow(root, opts.workflow); // throws if it doesn't exist
  const r = addTask(root, user, opts);
  const lines = [
    `Added Task ${r.number} to ${r.rel}.`,
    `  1. Write its checkboxes under "## Task ${r.number}" (link a spec in specs/ for bigger work)`,
    `  2. sgb run ${r.number}`,
  ];
  if (r.archived.length) lines.push(`Archived: ${r.archived.sort((a, b) => b - a).map((n) => `Task ${n}`).join(', ')}`);
  return { number: r.number, rel: r.rel, lines };
}
