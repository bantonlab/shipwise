// @ts-check
/**
 * What a person can do while a run waits on them: approve, or request changes. One
 * implementation behind `sgb approve|changes|qa|new` and the dashboard's gate nodes.
 * Each action returns the lines the CLI prints; failures throw SgbError.
 *
 * A run waits in two situations (see engine/factory.sh):
 *   - at a gate step: the decision is the gate's frontmatter key (e.g. status: approved in spec.md)
 *   - after an outcome the workflow has no arrow for ("stuck"): the decision goes in
 *     runs/decision.json, "pass" to continue as passed or "retry" to run the step again
 */
import fs from 'node:fs';
import path from 'node:path';
import { appendLine, readFrontmatter, setFrontmatter } from './frontmatter.js';
import { PKG, SgbError, insideTasks, isInstalled, resolveTask, taskDir, taskFile } from './paths.js';
import { readState } from './state.js';
import { loadWorkflow, taskWorkflowName } from './workflow.js';

/** @typedef {import('./paths.js').Task} Task */
/** @typedef {import('./workflow.js').Step} Step */

/**
 * Where a task is: its workflow, current step, and whether it waits on a person.
 * Before the first run, a task is at its workflow's start step.
 * @param {Task} task
 */
export function taskPosition(task) {
  const state = readState(task.abs);
  const name = state?.workflow ?? taskWorkflowName(task.abs);
  const { workflow } = loadWorkflow(task.root, name);
  const nodeId = state?.node ?? workflow.start;
  const step = workflow.nodes.find((n) => n.id === nodeId) ?? null;
  /** @type {'gate' | 'stuck' | null} */
  let waiting = null;
  if (state?.waiting_kind === 'stuck') waiting = 'stuck';
  else if (step?.type === 'gate' && !gateDecision(task, step)) waiting = 'gate';
  return { state, workflowName: name, workflow, nodeId, step, waiting, reason: state?.waiting_on ?? null };
}

/** The decision recorded in a gate's file, if any. @param {Task} task @param {Step} step */
export function gateDecision(task, step) {
  const v = readFrontmatter(path.join(task.abs, /** @type {string} */ (step.file)), /** @type {string} */ (step.key));
  if (v && v === step.approve) return 'approved';
  if (v && step.changes && v === step.changes) return 'changes';
  return null;
}

/** @param {Task} task @param {'pass' | 'retry'} outcome */
function decide(task, outcome) {
  const file = taskFile(task, path.join('runs', 'decision.json'));
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, `${JSON.stringify({ outcome, at: new Date().toISOString() })}\n`);
}

/** @param {ReturnType<typeof taskPosition>} pos @param {Task} task */
function notWaiting(pos, task) {
  const where = pos.step?.title ?? pos.nodeId;
  return new SgbError(`${task.name} isn't waiting on you (step: ${where}). Run sgb run ${task.name}`, 409);
}

/** `sgb approve`: approve the gate, or continue a stuck step as passed. @param {Task} task */
export function approve(task) {
  const pos = taskPosition(task);
  if (pos.waiting === 'stuck' && pos.step) {
    decide(task, 'pass');
    return { kind: 'stuck', lines: [`${pos.step.title ?? pos.nodeId}: continuing as passed.`] };
  }
  if (pos.waiting === 'gate' && pos.step) {
    const step = pos.step;
    const file = taskFile(task, /** @type {string} */ (step.file));
    setFrontmatter(file, /** @type {string} */ (step.key), /** @type {string} */ (step.approve));
    return { kind: 'gate', lines: [`${task.rel}/${step.file}: ${step.key}: ${step.approve}`] };
  }
  throw notWaiting(pos, task);
}

/**
 * `sgb changes`: send the gate back (or run a stuck step again). The note becomes a task in
 * tasks.md, which the builder works through.
 * @param {Task} task @param {string} note
 */
export function requestChanges(task, note) {
  if (!note) throw new SgbError('give a note describing the change');
  const pos = taskPosition(task);
  if (pos.waiting === 'stuck' && pos.step) {
    appendLine(taskFile(task, 'tasks.md'), `- [ ] ${note}`);
    decide(task, 'retry');
    return { kind: 'stuck', lines: [`Added the note to ${task.rel}/tasks.md; ${pos.step.title ?? pos.nodeId} runs again.`] };
  }
  if (pos.waiting === 'gate' && pos.step) {
    const step = pos.step;
    if (!step.changes) throw new SgbError(`${step.title ?? pos.nodeId} only takes approval. To change it, edit ${task.rel}/${step.file}.`, 409);
    appendLine(taskFile(task, 'tasks.md'), `- [ ] ${note}`);
    setFrontmatter(taskFile(task, /** @type {string} */ (step.file)), /** @type {string} */ (step.key), step.changes);
    return { kind: 'gate', lines: [`Changes requested at ${step.title ?? pos.nodeId}; the note is a task in ${task.rel}/tasks.md.`] };
  }
  throw notWaiting(pos, task);
}

/** `sgb qa`: request changes with the note tagged [qa]. @param {Task} task @param {string} issue */
export function addQaIssue(task, issue) {
  if (!issue) throw new SgbError('describe the issue: what is wrong, where, and what you expected');
  return requestChanges(task, `[qa] ${issue}`);
}

/**
 * `sgb new`: create a task folder from the templates, optionally for a named workflow.
 * @param {string} root @param {string} name @param {string} [user] @param {string} [workflow]
 */
export function newTask(root, name, user, workflow) {
  if (!isInstalled(root)) throw new SgbError('sgb-orchestrator isn\'t installed here. Run sgb init first.', 409);
  if (workflow) loadWorkflow(root, workflow); // throws if it doesn't exist
  const rel = taskDir(root, name, user);
  const abs = insideTasks(root, rel);
  if (fs.existsSync(abs)) throw new SgbError(`${rel} already exists`, 409);
  fs.mkdirSync(abs, { recursive: true });
  for (const f of ['spec.md', 'tasks.md']) fs.copyFileSync(path.join(PKG, 'templates', f), path.join(abs, f));
  if (workflow && workflow !== 'default') setFrontmatter(path.join(abs, 'spec.md'), 'workflow', workflow);
  const how = workflow && workflow !== 'default' ? ` (workflow: ${workflow})` : '';
  return { rel, lines: [`Created ${rel}/${how}\n  1. Write ${rel}/spec.md\n  2. sgb run ${name}`] };
}

export { resolveTask };
