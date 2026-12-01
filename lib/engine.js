/**
 * Runs a flow, one node at a time, for the /shipwise conductor in Claude Code.
 *
 * The conductor (the user's Claude Code session, following the /shipwise skill) does each
 * node's work: it starts or continues an agent, runs a workflow script or a command, or asks
 * the person at a gate. This module decides everything else, the same way every time: which
 * node is next, the exact prompt to send, which agent to continue, when an edge has run out of
 * tries. Between nodes, the run is a JSON file in .claude/shipwise/runs/<id>/run.json
 * (gitignored), which the UI also reads to show where each run is.
 *
 *   startRun  → the first action
 *   record    → the node's result in, the next action out
 *   goto/stop → for a run that's stuck, or one to end early
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { FLOWS_DIR, NPX, OUTPUT_TYPES, RUNS_DIR, checkFlow, fill, skillsOf } from './flow.js';
import { readConfig } from './config.js';
import { SKILLS_DIR } from './skills.js';

const NAME = /^[a-z0-9][a-z0-9_-]{0,63}$/;
const RUN_ID = /^[a-z0-9][a-z0-9_-]{0,100}$/;
const MAX_TEXT = 20000;
const MAX_STEPS = 200;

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
 * @property {string} [outcome] - next, pass, fail, approved or changes.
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
 * @property {import('./flow.js').Flow} snapshot - The flow as it was when the run started.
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
 * @property {import('./tasks.js').TaskRef} [taskRef] - The task in the task list it runs, if any.
 */

/**
 * What the conductor does next.
 *
 * @typedef {object} Action
 * @property {'agent' | 'workflow' | 'command' | 'gate' | 'stuck' | 'done' | 'stopped'} kind -
 *   What kind of work.
 * @property {string} [node] - The node it's for.
 * @property {string} [title] - The node's title.
 * @property {'fresh' | 'continue'} [mode] - agent: start a new agent, or continue agentId.
 * @property {string} [agentId] - agent with continue: who to send the prompt to.
 * @property {string} [prompt] - agent: the whole prompt to send.
 * @property {string} [model] - agent: the model, when the node sets one.
 * @property {string} [scriptPath] - workflow: the script to run.
 * @property {string} [run] - command: the shell command.
 * @property {string} [question] - gate: what to ask.
 * @property {string} [recap] - gate: what the run has done so far.
 * @property {string} [message] - stuck, done, stopped: what happened.
 * @property {string} [task] - done: the task-list task to write the result for, if any.
 * @property {string} [retro] - done: the retro's instructions, when the repo has it on.
 * @property {string[]} [options] - stuck: the nodes it could go to next.
 * @property {string} [next] - The command that reports this action's result.
 */

// ---------------------------------------------------------------------------------------------
// Flows on disk

/**
 * The repo's flows.
 *
 * @param {string} root - The repo root.
 * @returns {{ name: string, description: string, errors: number }[]} Each flow, by name.
 */
export function listFlows(root) {
  const dir = path.join(root, FLOWS_DIR);
  return entries(dir)
    .filter((file) => file.endsWith('.json') && NAME.test(file.slice(0, -5)))
    .sort()
    .map((file) => {
      const name = file.slice(0, -5);
      try {
        const flow = readFlow(root, name);
        return { name, description: String(flow.description ?? ''), errors: checkFlow(flow).errors.length };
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
 * Saves a flow, even one with errors (a draft); running it is what refuses errors.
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

  return checkFlow(flow);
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

// ---------------------------------------------------------------------------------------------
// Running

/**
 * Starts a run of a flow on a task.
 *
 * @param {string} root - The repo root.
 * @param {string} name - The flow's name.
 * @param {object} opts - The run's inputs.
 * @param {string} opts.task - The task: the seed every node works from.
 * @param {Record<string, string>} [opts.args] - Its args, besides the task.
 * @param {string} [opts.session] - The Claude Code session conducting it.
 * @param {import('./tasks.js').TaskRef} [opts.taskRef] - The task in the task list, if any.
 * @param {Date} [opts.now] - The time, for tests.
 * @returns {{ run: Run, action: Action }} The run, and its first action.
 * @throws {Error} When the flow has errors or there's no task.
 */
export function startRun(root, name, opts) {
  const flow = readFlow(root, name);
  const { errors } = checkFlow(flow);
  if (errors.length) throw new Error(`${name} has errors; fix them on the canvas (npx github:bantonlab/shipwise) first:\n- ${errors.join('\n- ')}`);
  if (!opts.task?.trim()) throw new Error('a run needs a task: what it should work on');

  /** @type {Record<string, string>} */
  const args = {};
  for (const arg of flow.args ?? []) {
    const value = opts.args?.[arg.name] ?? arg.default;
    if (value !== undefined) args[arg.name] = value;
  }
  const now = (opts.now ?? new Date()).toISOString();
  const stamp = now.slice(0, 19).replace(/[-:]/g, '').replace('T', '-');

  /** @type {Run} */
  const run = {
    id: `${stamp}-${name}-${crypto.randomBytes(2).toString('hex')}`.toLowerCase(),
    flow: name,
    snapshot: flow,
    task: opts.task.trim(),
    args,
    status: 'running',
    session: opts.session ?? '',
    started: now,
    updated: now,
    current: flow.nodes.find((/** @type {any} */ node) => node.kind === 'start').id,
    message: '',
    steps: [],
    outputs: {},
    agents: {},
    taken: {},
    ...(opts.taskRef ? { taskRef: opts.taskRef } : {}),
  };

  const action = advance(root, run, opts.now);
  return { run, action };
}

/**
 * Records the current node's result and moves the run on.
 *
 * @param {string} root - The repo root.
 * @param {string} runId - The run.
 * @param {object} result - What the node did.
 * @param {string} result.node - The node's id, which must be the current one.
 * @param {string} [result.reply] - agent: the agent's final reply; workflow: its result as
 *   JSON; command: the end of its output.
 * @param {string} [result.agentId] - agent: the agent that did it.
 * @param {number} [result.exitCode] - command: its exit code.
 * @param {'approved' | 'changes'} [result.outcome] - gate: the person's answer.
 * @param {string} [result.feedback] - gate: what the person said.
 * @param {Date} [result.now] - The time, for tests.
 * @returns {{ run: Run, action: Action }} The run, and what to do next.
 * @throws {Error} When the run has ended, or isn't at that node.
 */
export function record(root, runId, result) {
  const run = readRun(root, runId);
  if (run.status === 'done' || run.status === 'stopped') throw new Error(`the run has ${run.status}`);
  const step = run.steps.at(-1);
  if (run.current !== result.node || !step || step.node !== result.node || step.status !== 'running') {
    throw new Error(`the run is at ${run.current ?? 'no node'}, not ${result.node}: run \`shipwise status ${runId}\``);
  }
  const node = nodeOf(run, result.node);
  const { output, outcome } = resultOf(node, result);

  step.status = 'done';
  step.ended = (result.now ?? new Date()).toISOString();
  step.output = output;
  step.outcome = outcome;
  run.outputs[node.id] = output;
  if (node.kind === 'agent' && result.agentId) {
    step.agentId = result.agentId;
    run.agents[node.id] = result.agentId;
  }

  const edges = run.snapshot.edges.filter((edge) => edge.from === node.id);
  const edge = edges.find((each) => each.on === outcome) ?? edges.find((each) => each.on === 'next');
  if (!edge) {
    const stopped = node.kind === 'gate' && outcome === 'changes';
    return halt(root, run, stopped ? 'stopped' : 'stuck', stopped
      ? `Changes were asked for at "${title(node)}", and the workflow has no changes edge, so it stopped.`
      : `"${title(node)}" ended with ${outcome}, and no edge leaves it for that.`, result.now);
  }

  run.taken[edge.id] = (run.taken[edge.id] ?? 0) + 1;
  if (edge.max !== undefined && run.taken[edge.id] > edge.max) {
    const target = nodeOf(run, edge.to);
    return halt(root, run, 'stuck', `"${title(node)}" → "${title(target)}" (${edge.on}) has run its ${edge.max} `
      + `tries. Pick where to go: retry "${title(target)}" anyway, go somewhere else, or stop.`, result.now);
  }

  run.current = edge.to;
  const action = advance(root, run, result.now);
  return { run, action };
}

/**
 * Sends a stuck or waiting run to a node, as the person decided.
 *
 * @param {string} root - The repo root.
 * @param {string} runId - The run.
 * @param {string} nodeId - Where to go.
 * @returns {{ run: Run, action: Action }} The run, and that node's action.
 * @throws {Error} When there's no such node, or the run has ended.
 */
export function gotoNode(root, runId, nodeId) {
  const run = readRun(root, runId);
  if (run.status === 'done' || run.status === 'stopped') throw new Error(`the run has ${run.status}`);
  nodeOf(run, nodeId);

  const step = run.steps.at(-1);
  if (step?.status === 'running') {
    step.status = 'done';
    step.ended = new Date().toISOString();
    step.outcome = 'skipped';
  }
  run.current = nodeId;
  run.status = 'running';
  run.message = '';

  return { run, action: advance(root, run) };
}

/**
 * Ends a run early.
 *
 * @param {string} root - The repo root.
 * @param {string} runId - The run.
 * @returns {Run} The stopped run.
 */
export function stopRun(root, runId) {
  const run = readRun(root, runId);
  if (run.status !== 'done') halt(root, run, 'stopped', 'Stopped by the person running it.');

  return run;
}

/**
 * What the run is waiting for now: its current action, without changing it.
 *
 * @param {string} root - The repo root.
 * @param {string} runId - The run.
 * @returns {{ run: Run, action: Action }} The run and its action.
 */
export function currentAction(root, runId) {
  const run = readRun(root, runId);
  return { run, action: actionFor(root, run) };
}

// ---------------------------------------------------------------------------------------------
// Moving through the graph

/**
 * Moves through nodes that need no work (start), starts the current node's step, saves the
 * run, and returns what the conductor does next.
 *
 * @param {string} root - The repo root.
 * @param {Run} run - The run, with current set.
 * @param {Date} [now] - The time.
 * @returns {Action} The action.
 */
function advance(root, run, now) {
  const time = (now ?? new Date()).toISOString();
  run.updated = time;

  for (let hops = 0; run.current && hops < 50; hops += 1) {
    const node = nodeOf(run, run.current);
    if (node.kind === 'start') {
      const edge = run.snapshot.edges.find((each) => each.from === node.id && each.on === 'next');
      run.current = edge ? edge.to : null;
      continue;
    }
    if (node.kind === 'end') {
      run.status = 'done';
      run.message = `Finished at "${title(node)}".`;
      saveRun(root, run);
      return actionFor(root, run);
    }
    break;
  }

  if (run.steps.length >= MAX_STEPS) {
    return halt(root, run, 'stuck', `The run has taken ${MAX_STEPS} steps, so it stopped to check with you.`, now).action;
  }

  const node = nodeOf(run, /** @type {string} */ (run.current));
  run.status = node.kind === 'gate' ? 'waiting' : 'running';
  run.message = '';
  /** @type {Step} */
  const step = { node: node.id, kind: node.kind, title: title(node), status: 'running', started: time };
  if (node.kind === 'agent') step.mode = continueTarget(run, node) ? 'continue' : 'fresh';
  run.steps.push(step);
  saveRun(root, run);

  return actionFor(root, run);
}

/**
 * Stops a run where it is, as stuck or stopped, and saves it.
 *
 * @param {string} root - The repo root.
 * @param {Run} run - The run.
 * @param {'stuck' | 'stopped'} status - Why.
 * @param {string} message - What happened.
 * @param {Date} [now] - The time.
 * @returns {{ run: Run, action: Action }} The run, and its stuck or stopped action.
 */
function halt(root, run, status, message, now) {
  run.status = status;
  run.message = message;
  run.updated = (now ?? new Date()).toISOString();
  saveRun(root, run);

  return { run, action: actionFor(root, run) };
}

/**
 * The action for a run as it stands.
 *
 * @param {string} root - The repo root.
 * @param {Run} run - The run.
 * @returns {Action} The action.
 */
function actionFor(root, run) {
  const report = `${cliCommand()} next ${run.id} --node ${run.current}`;
  if (run.status === 'done') {
    const retro = readConfig(root).retro ? { retro: `${SKILLS_DIR}/shipwise/retro.md` } : {};
    if (!run.taskRef) return { kind: 'done', message: run.message, ...retro };
    return {
      kind: 'done',
      message: run.message,
      ...retro,
      task: `Task ${run.taskRef.number} in ${run.taskRef.file}`,
      next: `${cliCommand()} result ${run.id} <<'SHIPWISE_RESULT'\n<what was done and why, in a sentence or two; then at most three lines, each a decision a later task needs>\nSHIPWISE_RESULT`,
    };
  }
  if (run.status === 'stopped') return { kind: 'stopped', message: run.message };
  if (run.status === 'stuck') {
    return {
      kind: 'stuck',
      node: run.current ?? undefined,
      message: run.message,
      options: run.snapshot.nodes.filter((node) => node.kind !== 'start').map((node) => node.id),
      next: `${cliCommand()} goto ${run.id} <node>   (or: ${cliCommand()} stop ${run.id})`,
    };
  }

  const node = nodeOf(run, /** @type {string} */ (run.current));
  const values = { task: run.task, args: run.args, outputs: run.outputs };
  switch (node.kind) {
    case 'agent': {
      const agentId = continueTarget(run, node);
      return {
        kind: 'agent',
        node: node.id,
        title: title(node),
        mode: agentId ? 'continue' : 'fresh',
        agentId: agentId ?? undefined,
        prompt: agentPrompt(root, run, node, Boolean(agentId)),
        model: node.model,
        next: `${report} --agent-id <the agent's id> <<'SHIPWISE_REPLY'\n<its final reply, verbatim>\nSHIPWISE_REPLY`,
      };
    }
    case 'parallel':
      return {
        kind: 'workflow',
        node: node.id,
        title: title(node),
        scriptPath: writeParallelScript(root, run, node),
        next: `${report} <<'SHIPWISE_REPLY'\n<the workflow's result, as JSON>\nSHIPWISE_REPLY`,
      };
    case 'command':
      return {
        kind: 'command',
        node: node.id,
        title: title(node),
        run: String(node.run),
        next: `${report} --exit-code <its exit code> <<'SHIPWISE_REPLY'\n<the last 50 lines of its output>\nSHIPWISE_REPLY`,
      };
    case 'gate':
      return {
        kind: 'gate',
        node: node.id,
        title: title(node),
        question: fill(String(node.question), values),
        recap: recap(run),
        next: `${report} --outcome approved   (or --outcome changes --feedback "<what they said>")`,
      };
    default:
      return { kind: 'stuck', message: `can't run a ${node.kind} node` };
  }
}

/**
 * The agent an agent node continues: the one that last did the node it names, if that ran.
 *
 * @param {Run} run - The run.
 * @param {any} node - The agent node.
 * @returns {string | null} The agent's id, or null to start a fresh one.
 */
function continueTarget(run, node) {
  if ((node.context ?? 'fresh') !== 'continue') return null;
  return run.agents[node.from] ?? null;
}

/**
 * The prompt an agent node sends.
 *
 * @param {string} root - The repo root.
 * @param {Run} run - The run.
 * @param {any} node - The node.
 * @param {boolean} continuing - Whether it goes to an agent that already has the context.
 * @returns {string} The prompt.
 */
function agentPrompt(root, run, node, continuing) {
  const values = { task: run.task, args: run.args, outputs: run.outputs };
  /** @type {string[]} */
  const parts = [];

  if (continuing) {
    parts.push(`Next step of the "${run.flow}" workflow: ${title(node)}.`);
  } else {
    parts.push(`You're one step of the "${run.flow}" workflow, run by shipwise in this repo. Other `
      + 'agents did the steps before you; you start fresh.');
    parts.push(`## The task\n\n${run.task}`);
    if ((node.context ?? 'fresh') === 'handoff' && node.brief) {
      parts.push(`## Handed over from earlier steps\n\n${fill(node.brief, values)}`);
    } else if (node.context === 'continue') {
      parts.push(`(This step was meant to continue the agent from "${node.from}", which didn't run, `
        + 'so you start fresh.)');
    }
    parts.push(`## This step: ${title(node)}`);
  }
  if (skillsOf(node).length) parts.push(skillLines(root, skillsOf(node)));
  parts.push(fill(String(node.prompt), values));
  parts.push(replyFormat(node));

  return parts.join('\n\n');
}

/**
 * How an agent is told to follow a skill: the repo's copy when there is one, else the skill
 * Claude Code loads by that name (an installed one, such as gstack's or pstack:deslop).
 *
 * @param {string} root - The repo root.
 * @param {string} skill - The skill's name.
 * @returns {string} The instruction.
 */
function skillLine(root, skill) {
  const own = path.join(SKILLS_DIR, skill, 'SKILL.md');
  if (!skill.includes(':') && fs.existsSync(path.join(root, own))) return `Read ${own} first and follow it.`;

  return `Load the ${skill} skill with the Skill tool first and follow it.`;
}

/**
 * How an agent is told to follow its skills: one line for one skill, else a list in order.
 *
 * @param {string} root - The repo root.
 * @param {string[]} skills - The skills' names.
 * @returns {string} The instructions.
 */
function skillLines(root, skills) {
  if (skills.length === 1) return skillLine(root, skills[0]);
  const lines = skills.map((skill) => `- ${skillLine(root, skill).replace(' first and follow it.', '')}`);

  return `Before you start, take in each of these skills and follow them all; where they disagree, the earlier one wins:\n${lines.join('\n')}`;
}

/**
 * How an agent must end its reply, so its output can be read.
 *
 * @param {any} node - The agent node.
 * @returns {string} The instruction.
 */
function replyFormat(node) {
  const fields = [`"summary": what you did and found, in a few lines`];
  if (node.decides) fields.push(`"passed": true or false. ${node.decides}`);
  for (const field of node.outputs ?? []) {
    fields.push(`"${field.name}" (${field.type ?? 'text'})${field.description ? `: ${field.description}` : ''}`);
  }

  return '## Your reply\n\nEnd your reply with one JSON object in a ```json fenced block, with:\n'
    + fields.map((field) => `- ${field}`).join('\n');
}

/**
 * A short account of the run so far, for the person at a gate.
 *
 * @param {Run} run - The run.
 * @returns {string} One line per finished step.
 */
function recap(run) {
  return run.steps
    .filter((step) => step.status === 'done')
    .map((step) => {
      const summary = step.output?.summary ?? (step.kind === 'command' ? `exit ${step.output?.exitCode}` : '');
      return `- ${step.title} (${step.outcome}): ${String(summary).split('\n')[0].slice(0, 300)}`;
    })
    .join('\n');
}

/**
 * A node's output and outcome, from what the conductor reported.
 *
 * @param {any} node - The node.
 * @param {Parameters<typeof record>[2]} result - What was reported.
 * @returns {{ output: any, outcome: string }} The output and the outcome.
 * @throws {Error} When a gate's answer is missing.
 */
function resultOf(node, result) {
  const reply = cut(String(result.reply ?? ''));
  switch (node.kind) {
    case 'agent': {
      const output = parseReply(reply);
      const outcome = node.decides ? (output.passed === true ? 'pass' : 'fail') : 'next';
      return { output, outcome };
    }
    case 'parallel': {
      let output;
      try {
        output = JSON.parse(reply);
      } catch {
        output = { results: [], summary: reply };
      }
      const confirmed = Array.isArray(output?.confirmed) ? output.confirmed : [];
      const outcome = node.verify ? (confirmed.length ? 'fail' : 'pass') : 'next';
      return { output, outcome };
    }
    case 'command': {
      const exitCode = Number(result.exitCode ?? 1);
      return { output: { exitCode, output: reply }, outcome: exitCode === 0 ? 'pass' : 'fail' };
    }
    case 'gate':
      if (result.outcome !== 'approved' && result.outcome !== 'changes') {
        throw new Error('a gate needs --outcome approved or --outcome changes');
      }
      return {
        output: { approved: result.outcome === 'approved', feedback: result.feedback ?? '' },
        outcome: result.outcome,
      };
    default:
      return { output: {}, outcome: 'next' };
  }
}

/**
 * An agent's output, from the last ```json block of its reply; the text before it is the
 * summary when the block has none.
 *
 * @param {string} reply - The agent's final reply.
 * @returns {Record<string, any>} The output.
 */
export function parseReply(reply) {
  const blocks = [...reply.matchAll(/```json\s*\n([\s\S]*?)```/g)];
  const last = blocks.at(-1);
  if (last) {
    try {
      const output = JSON.parse(last[1]);
      if (output && typeof output === 'object' && !Array.isArray(output)) {
        if (typeof output.summary !== 'string') output.summary = reply.slice(0, last.index).trim();
        return output;
      }
    } catch {
      // not JSON after all: keep the text
    }
  }

  return { summary: reply.trim() };
}

// ---------------------------------------------------------------------------------------------
// Parallel nodes, as Claude Code workflow scripts

/**
 * Writes the workflow script for a parallel node into the run's folder.
 *
 * Everything the script needs is written into it as JSON literals: the prompts are filled
 * before the script is written, so nothing in them can break the script.
 *
 * @param {string} root - The repo root.
 * @param {Run} run - The run.
 * @param {any} node - The parallel node.
 * @returns {string} The script's absolute path.
 */
function writeParallelScript(root, run, node) {
  const values = { task: run.task, args: run.args, outputs: run.outputs };
  const phase = title(node);
  const brief = node.brief ? `\n\n## Handed over from earlier steps\n\n${fill(node.brief, values)}` : '';
  const agents = node.agents.map((/** @type {any} */ agent, /** @type {number} */ index) => ({
    label: agent.label || `${node.id} ${index + 1}`,
    prompt: [
      `You're one of several agents working at once in the "${run.flow}" workflow, run by `
        + `shipwise in this repo.\n\n## The task\n\n${run.task}${brief}`,
      skillsOf(agent).length ? skillLines(root, skillsOf(agent)) : '',
      fill(String(agent.prompt), values),
    ].filter(Boolean).join('\n\n'),
  }));
  const options = { phase, ...(node.model ? { model: node.model } : {}), ...(node.effort ? { effort: node.effort } : {}) };

  const lines = [
    'export const meta = {',
    `  name: ${JSON.stringify(`${run.flow}-${node.id}`)},`,
    `  description: ${JSON.stringify(`"${phase}" of the ${run.flow} workflow (shipwise run ${run.id})`)},`,
    `  phases: [{ title: ${JSON.stringify(phase)} }${node.verify ? ', { title: "Verify" }' : ''}],`,
    '}',
    '',
    `// Written by shipwise for run ${run.id}. It's regenerated each time the node runs.`,
    `const SCHEMA = ${JSON.stringify(schemaOf(node.outputs ?? []))}`,
    `const AGENTS = ${JSON.stringify(agents, null, 2)}`,
    `const OPTIONS = ${JSON.stringify(options)}`,
    '',
    `phase(${JSON.stringify(phase)})`,
    'const results = (await parallel(AGENTS.map((each) => () => (',
    '  agent(each.prompt, { ...OPTIONS, label: each.label, schema: SCHEMA })',
    ')))).filter((result) => result !== null && result !== undefined)',
  ];

  if (node.verify) {
    const verdict = {
      type: 'object',
      properties: { refuted: { type: 'boolean' }, reason: { type: 'string' } },
      required: ['refuted', 'reason'],
    };
    const skeptic = `${fill(String(node.verify.prompt), values)}\n\n## The task\n\n${run.task}\n\n## The finding\n\n`;
    lines.push(
      '',
      `const VERDICT = ${JSON.stringify(verdict)}`,
      `const SKEPTIC = ${JSON.stringify(skeptic)}`,
      `const VOTES = ${Number(node.verify.votes)}`,
      `const FIELD = ${JSON.stringify(node.verify.field)}`,
      'const items = results.flatMap((result) => (Array.isArray(result[FIELD]) ? result[FIELD] : []))',
      'phase("Verify")',
      'const confirmed = (await pipeline(items, (prev, item, index) => parallel(',
      '  Array.from({ length: VOTES }, (_, vote) => () => agent(',
      '    `${SKEPTIC}${JSON.stringify(item, null, 2)}\\n\\nTry to refute it. Set refuted to true if it '
        + 'doesn\'t hold up, and when you aren\'t sure.`,',
      '    { ...OPTIONS, phase: "Verify", label: `skeptic ${index + 1}.${vote + 1}`, schema: VERDICT },',
      '  )),',
      ').then((votes) => {',
      '  const upheld = votes.filter((vote) => vote && !vote.refuted).length',
      '  return upheld >= Math.floor(VOTES / 2) + 1 ? item : null',
      '}))).filter((item) => item !== null && item !== undefined)',
      'log(`${confirmed.length} of ${items.length} findings held up`)',
      'return { results, confirmed }',
    );
  } else {
    lines.push('return { results }');
  }

  const file = path.join(runDir(root, run.id), `${node.id}.js`);
  fs.writeFileSync(file, `${lines.join('\n')}\n`);
  return file;
}

/**
 * The JSON Schema for a node's output fields, always with a summary.
 *
 * @param {import('./flow.js').OutputField[]} fields - The fields.
 * @returns {object} The schema.
 */
function schemaOf(fields) {
  /** @type {Record<string, any>} */
  const properties = { summary: { type: 'string', description: 'what you did and found, in a few lines' } };
  for (const field of fields) {
    properties[field.name] = { ...OUTPUT_TYPES[field.type ?? 'text'], ...(field.description ? { description: field.description } : {}) };
  }

  return { type: 'object', properties, required: Object.keys(properties) };
}

// ---------------------------------------------------------------------------------------------
// Runs on disk

/**
 * The repo's runs, newest first.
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
 * A run from its file.
 *
 * @param {string} root - The repo root.
 * @param {string} runId - The run.
 * @returns {Run} The run.
 * @throws {Error} When there's no such run.
 */
export function readRun(root, runId) {
  const file = path.join(runDir(root, runId), 'run.json');
  if (!fs.existsSync(file)) throw new Error(`no run ${runId}`);

  return JSON.parse(fs.readFileSync(file, 'utf8'));
}

/**
 * Saves a run, atomically, so the UI never reads half a file.
 *
 * @param {string} root - The repo root.
 * @param {Run} run - The run.
 */
function saveRun(root, run) {
  const dir = runDir(root, run.id);
  fs.mkdirSync(dir, { recursive: true });
  const tmp = path.join(dir, `run.json.${process.pid}.tmp`);
  fs.writeFileSync(tmp, `${JSON.stringify(run, null, 2)}\n`);
  fs.renameSync(tmp, path.join(dir, 'run.json'));
}

/**
 * A run's folder.
 *
 * @param {string} root - The repo root.
 * @param {string} runId - The run.
 * @returns {string} The path.
 * @throws {Error} When the id isn't valid.
 */
function runDir(root, runId) {
  if (!RUN_ID.test(runId)) throw new Error(`not a run id: ${runId}`);
  return path.join(root, RUNS_DIR, runId);
}

// ---------------------------------------------------------------------------------------------
// Helpers

/**
 * How the conductor calls this CLI again: the script that's running now, else npx.
 *
 * @returns {string} The command, such as `node /path/to/bin/shipwise.js`.
 */
function cliCommand() {
  const script = process.argv[1] ?? '';
  return script.endsWith('shipwise.js') ? `node ${shellQuote(script)}` : NPX;
}

/**
 * A run's node, by id.
 *
 * @param {Run} run - The run.
 * @param {string} id - The node's id.
 * @returns {any} The node.
 * @throws {Error} When there's no such node.
 */
function nodeOf(run, id) {
  const node = run.snapshot.nodes.find((each) => each.id === id);
  if (!node) throw new Error(`the workflow has no node "${id}"`);
  return node;
}

/**
 * A node's title, or its id.
 *
 * @param {any} node - The node.
 * @returns {string} The title.
 */
function title(node) {
  return node.title || node.id;
}

/**
 * Text cut to a length the run file can hold.
 *
 * @param {string} text - The text.
 * @returns {string} At most MAX_TEXT characters.
 */
function cut(text) {
  return text.length > MAX_TEXT ? `${text.slice(0, MAX_TEXT)}\n… (cut)` : text;
}

/**
 * Quotes a path for a POSIX shell when it needs it.
 *
 * @param {string} text - The path.
 * @returns {string} The path, quoted unless it's plainly safe.
 */
function shellQuote(text) {
  return /^[\w./-]+$/.test(text) ? text : `'${text.replace(/'/g, "'\\''")}'`;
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
