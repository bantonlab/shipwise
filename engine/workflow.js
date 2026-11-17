// @ts-check
/**
 * Workflows: the graph the engine runs, stored as files in the target repo.
 *
 *   sgb-orchestrator/workflows/<name>.json         steps and arrows (what runs)
 *   sgb-orchestrator/workflows/<name>.layout.json  node positions (only the editor reads it,
 *                                                  so moving a box never shows up in a logic diff)
 *
 * A repo without workflows/default.json uses the package's templates/workflows/default.json.
 * A task runs the workflow named by a `Workflow: <name>` line in its tasks.md section, else default.
 *
 * Step types and the outcomes their arrows can take:
 *   skill    one `claude -p` run with the step's skills: names   pass | fail (blocked, or a review
 *            in .claude/skills/, patterns like review-*, or       that found something to change)
 *            paths to files or folders of instructions. Builder   | each of its `outcomes`
 *            steps resume one session; fresh steps start clean;
 *            read-only steps review. `changes: true` points the
 *            step at the change set so far.
 *   command  a shell command, e.g. the tests. It can write        pass (exit 0) | fail | each of its
 *            key=value lines to $SGB_OUTPUT: outcome=<name>,      `outcomes` | the outcomes its
 *            its decisions, and named outputs ({out.step.key}).   `exits` map exit codes to
 *   parallel runs its `steps` (fresh Skill steps, or Commands)    pass (all passed) | fail
 *            at once; their feedback goes on together
 *   workflow runs another workflow inside this run               pass | fail | the `outcome` of the
 *                                                                 End step it reached
 *   gate     waits for a person (sgb approve / changes / choose, approved | changes | each of its
 *            or the dashboard); the decision is kept with the     `choices`
 *            run. "Request changes" needs a changes arrow.
 *   end      the run is done (in a workflow a Workflow step started: back to that step, with this
 *            End's `outcome`, default pass)
 * When a step's outcome has no arrow, the run waits for a person, like a gate.
 * An arrow may set `max`: how many times a run may take it. Every loop needs one.
 * Skill and Command steps can set `timeout` (seconds) and `retries` (runs again on fail first).
 *
 * Each step's feedback goes to the next step's prompt. The workflow can name decisions
 * (`decisions: { name: "when it applies" }`): a Skill or Command step with `decides: [name]` makes
 * them, and a step with `when: name` is skipped unless one was made: it follows its `skipped`
 * arrow, else counts as passed (approved, for a gate). `inputs: { name: "default" }` are values
 * a run can be given (`sgb run N --set name=value`), used as {input.name}; an input named after a
 * decision, set to true, makes that decision.
 */
import fs from 'node:fs';
import path from 'node:path';
import { DIR, NAME, PKG, SgbError, insideDir } from './paths.js';

/** Each type's built-in outcomes; steps can add their own (see stepOutcomes). */
export const STEP_TYPES = /** @type {const} */ ({
  skill: { outcomes: ['pass', 'fail'], label: 'Skill' },
  command: { outcomes: ['pass', 'fail'], label: 'Command' },
  parallel: { outcomes: ['pass', 'fail'], label: 'Parallel' },
  workflow: { outcomes: ['pass', 'fail'], label: 'Workflow' },
  gate: { outcomes: ['approved', 'changes'], label: 'Gate' },
  end: { outcomes: [], label: 'End' },
});

const OUTCOME = /^[a-z][a-z0-9_-]*$/;
const RESERVED = ['pass', 'fail', 'approved', 'changes', 'retry', 'skipped'];

/**
 * The outcomes a step's arrows can take: its type's, plus its own `outcomes`, the outcomes its
 * `exits` name, a gate's `choices`, a Workflow step's End outcomes, and `skipped` for a step with
 * `when`. The dashboard has a copy of this (ui/src/Diagram.jsx).
 * @param {Step} n @param {Record<string, string[]>} [workflowEnds] each workflow's End outcomes
 * @returns {string[]}
 */
export function stepOutcomes(n, workflowEnds = {}) {
  const base = /** @type {readonly string[]} */ (STEP_TYPES[n.type]?.outcomes ?? []);
  const own = [
    ...(n.type === 'skill' || n.type === 'command' ? Object.keys(n.outcomes ?? {}) : []),
    ...(n.type === 'command' ? Object.values(n.exits ?? {}) : []),
    ...(n.type === 'gate' ? Object.keys(n.choices ?? {}) : []),
    ...(n.type === 'workflow' && n.workflow ? workflowEnds[n.workflow] ?? [] : []),
    ...(n.when && n.type !== 'end' ? ['skipped'] : []),
  ];
  return [...new Set([...base, ...own])];
}

/** The outcomes a workflow's End steps finish with. @param {Workflow} wf */
export function endOutcomes(wf) {
  return [...new Set((wf.nodes ?? []).filter((n) => n.type === 'end').map((n) => n.outcome || 'pass'))];
}

/**
 * @typedef {{
 *   id: string, type: keyof typeof STEP_TYPES, title?: string, when?: string,
 *   skills?: string[], skill?: string, prompt?: string, session?: 'builder' | 'fresh', readOnly?: boolean,
 *   changes?: boolean, decides?: string[], tools?: string[], model?: string,
 *   outcomes?: Record<string, string>, timeout?: number, retries?: number,
 *   run?: string, exits?: Record<string, string>, sendOutput?: boolean,
 *   steps?: string[], workflow?: string,
 *   file?: string, message?: string, choices?: Record<string, string>,
 *   keep?: boolean, outcome?: string
 * }} Step
 * @typedef {{ from: string, to: string, on: string, max?: number }} Arrow
 * @typedef {{
 *   name?: string, description?: string, start: string, nodes: Step[], edges: Arrow[],
 *   decisions?: Record<string, string>, inputs?: Record<string, string>
 * }} Workflow
 * @typedef {Record<string, { x: number, y: number }>} Layout
 */

export const WORKFLOW_NAME = NAME;
const BUILTIN = path.join(PKG, 'templates', 'workflows');

/** @param {string} root */
export function workflowsDir(root) {
  return path.join(root, DIR, 'workflows');
}

/** @param {string} name */
function checkName(name) {
  if (!WORKFLOW_NAME.test(name)) throw new SgbError('workflow names use lowercase letters, digits and dashes', 400);
}

/** @param {string} file */
function readJson(file) {
  return JSON.parse(fs.readFileSync(file, 'utf8'));
}

/** Names of the repo's workflows, plus the built-in default. @param {string} root */
export function listWorkflows(root) {
  const dir = workflowsDir(root);
  const names = new Set(['default']);
  if (fs.existsSync(dir)) {
    for (const f of fs.readdirSync(dir)) {
      const m = f.match(/^([a-z0-9][a-z0-9-]*)\.json$/);
      if (m && !f.endsWith('.layout.json')) names.add(m[1]);
    }
  }
  return [...names].sort((a, b) => (a === 'default' ? -1 : b === 'default' ? 1 : a.localeCompare(b)));
}

/**
 * @param {string} root @param {string} name
 * @returns {{ name: string, workflow: Workflow, layout: Layout, builtin: boolean, file: string }}
 */
export function loadWorkflow(root, name) {
  checkName(name);
  const own = path.join(workflowsDir(root), `${name}.json`);
  const builtin = !fs.existsSync(own);
  if (builtin && name !== 'default') throw new SgbError(`no workflow "${name}" (looked for ${DIR}/workflows/${name}.json)`, 404);
  const dir = builtin ? BUILTIN : workflowsDir(root);
  let workflow;
  try {
    workflow = readJson(path.join(dir, `${name}.json`));
  } catch (e) {
    throw new SgbError(`${DIR}/workflows/${name}.json isn't valid JSON: ${/** @type {Error} */ (e).message}`, 422);
  }
  /** @type {Layout} */
  let layout = {};
  try {
    layout = readJson(path.join(dir, `${name}.layout.json`));
  } catch {
    /* no layout yet: the editor places the nodes */
  }
  return { name, workflow, layout, builtin, file: path.relative(root, path.join(dir, `${name}.json`)) };
}

/**
 * Save a workflow and its layout. Refuses invalid workflows; only ever writes inside
 * sgb-orchestrator/workflows/.
 * @param {string} root @param {string} name @param {Workflow} workflow @param {Layout} [layout]
 */
export function saveWorkflow(root, name, workflow, layout = {}) {
  checkName(name);
  const { errors } = validateWorkflow(workflow, { skills: listSkills(root), root });
  if (errors.length) throw new SgbError(`the workflow has problems:\n- ${errors.join('\n- ')}`, 422);
  const file = insideDir(root, 'workflows', path.join(workflowsDir(root), `${name}.json`));
  const layoutFile = insideDir(root, 'workflows', path.join(workflowsDir(root), `${name}.layout.json`));
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const clean = { ...workflow, name };
  fs.writeFileSync(file, `${JSON.stringify(clean, null, 2)}\n`);
  /** @type {Layout} */
  const pos = {};
  for (const n of workflow.nodes) if (layout[n.id]) pos[n.id] = { x: Math.round(layout[n.id].x), y: Math.round(layout[n.id].y) };
  fs.writeFileSync(layoutFile, `${JSON.stringify(pos, null, 2)}\n`);
  return { file: path.relative(root, file) };
}

/** @param {string} root @param {string} name */
export function deleteWorkflow(root, name) {
  checkName(name);
  if (name === 'default') throw new SgbError('the default workflow can be edited but not deleted', 409);
  for (const f of [`${name}.json`, `${name}.layout.json`]) {
    const file = insideDir(root, 'workflows', path.join(workflowsDir(root), f));
    fs.rmSync(file, { force: true });
  }
}

/** Skills in the repo's .claude/skills/ (folders with a SKILL.md). @param {string} root */
export function listSkills(root) {
  const dir = path.join(root, '.claude', 'skills');
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir).filter((s) => fs.existsSync(path.join(dir, s, 'SKILL.md'))).sort();
}

/** A step's skill entries: `skills`, plus the older single `skill`. @param {Step} n @returns {string[]} */
export function stepSkills(n) {
  return [...(Array.isArray(n.skills) ? n.skills : []), ...(n.skill ? [n.skill] : [])].filter((x) => typeof x === 'string' && x.trim());
}

/** A skills entry that names files rather than skills: a path, or a .md file. @param {string} e */
export const isSkillPath = (e) => e.includes('/') || e.endsWith('.md');

/** @param {string} pattern a skill name with * wildcards @param {string[]} skills */
function matchSkills(pattern, skills) {
  const re = new RegExp(`^${pattern.split('*').map((x) => x.replace(/[.+?^${}()|[\]\\]/g, '\\$&')).join('.*')}$`);
  return skills.filter((s) => re.test(s));
}

/**
 * Check a workflow. Errors stop it from saving or running; warnings are shown in the editor.
 * @param {Workflow} wf @param {{ skills?: string[], root?: string }} [ctx] root: to check skill paths exist
 */
export function validateWorkflow(wf, ctx = {}) {
  /** @type {string[]} */
  const errors = [];
  /** @type {string[]} */
  const warnings = [];
  if (!wf || !Array.isArray(wf.nodes) || !Array.isArray(wf.edges)) return { errors: ['a workflow needs "nodes" and "edges" lists'], warnings };
  /** @type {Map<string, Step>} */
  const ids = new Map();
  const decisions = new Set(Object.keys(wf.decisions ?? {}));
  for (const d of decisions) if (!/^[a-z][a-z0-9_]*$/.test(d)) errors.push(`decision "${d}": names use lowercase letters, digits and _`);
  for (const [d, why] of Object.entries(wf.decisions ?? {})) if (typeof why !== 'string' || !why.trim()) errors.push(`decision "${d}": say when it applies`);
  for (const [k, v] of Object.entries(wf.inputs ?? {})) {
    if (!/^[A-Za-z][A-Za-z0-9_]*$/.test(k)) errors.push(`input "${k}": names use letters, digits and _`);
    if (!['string', 'number', 'boolean'].includes(typeof v)) errors.push(`input "${k}": the default must be text`);
  }
  /** @type {Record<string, string[]>} */
  const workflowEnds = {};
  for (const n of wf.nodes) {
    if (n.type !== 'workflow' || !n.workflow || !ctx.root || n.workflow in workflowEnds) continue;
    try {
      workflowEnds[n.workflow] = endOutcomes(loadWorkflow(ctx.root, n.workflow).workflow);
    } catch {
      /* reported below */
    }
  }
  const branches = new Set(wf.nodes.flatMap((n) => (n.type === 'parallel' && Array.isArray(n.steps) ? n.steps : [])));
  /** @param {string} label @param {string} what @param {Record<string, unknown> | undefined} map */
  const names = (label, what, map) => {
    for (const k of Object.keys(map ?? {})) {
      if (!OUTCOME.test(k)) errors.push(`${label}: ${what} "${k}": names use lowercase letters, digits, - and _`);
      else if (RESERVED.includes(k)) errors.push(`${label}: ${what} "${k}" is a built-in outcome; pick another name`);
    }
  };
  for (const n of wf.nodes) {
    const label = n.title || n.id;
    if (!n.id || !/^[a-z0-9][a-z0-9_-]*$/.test(n.id)) errors.push(`step "${n.id}": ids use lowercase letters, digits, - and _`);
    if (ids.has(n.id)) errors.push(`two steps have the id "${n.id}"`);
    ids.set(n.id, n);
    if (!(n.type in STEP_TYPES)) {
      errors.push(`${label}: unknown step type "${n.type}"`);
      continue;
    }
    if (n.type === 'skill') {
      const skills = stepSkills(n);
      if (!skills.length && !n.prompt?.trim()) errors.push(`${label}: pick a skill or write a prompt`);
      for (const e of skills) {
        if (isSkillPath(e)) {
          if (path.isAbsolute(e) || e.split(/[\\/]/).includes('..')) errors.push(`${label}: "${e}" must be a path inside the repo`);
          else if (ctx.root && !fs.existsSync(path.join(ctx.root, e))) warnings.push(`${label}: "${e}" doesn't exist`);
        } else if (ctx.skills && !(e.includes('*') ? matchSkills(e, ctx.skills).length : ctx.skills.includes(e))) {
          warnings.push(`${label}: skill "${e}" isn't in .claude/skills/`);
        }
      }
    }
    if (n.type === 'skill' || n.type === 'command') {
      for (const d of n.decides ?? []) if (!decisions.has(d)) errors.push(`${label}: decides "${d}", which isn't one of the workflow's decisions`);
      names(label, 'outcome', n.outcomes);
      if (n.timeout !== undefined && !(Number.isInteger(n.timeout) && n.timeout >= 1)) errors.push(`${label}: timeout is a whole number of seconds`);
    } else {
      if (n.decides?.length) errors.push(`${label}: only Skill and Command steps can make decisions`);
      if (n.timeout !== undefined) errors.push(`${label}: only Skill and Command steps take a timeout`);
    }
    if (n.retries !== undefined) {
      if (!['skill', 'command', 'parallel'].includes(n.type)) errors.push(`${label}: only Skill, Command and Parallel steps retry`);
      else if (!(Number.isInteger(n.retries) && n.retries >= 0 && n.retries <= 10)) errors.push(`${label}: retries is a whole number from 0 to 10`);
    }
    if (n.type === 'command') {
      for (const [code, o] of Object.entries(n.exits ?? {})) {
        if (!/^\d+$/.test(code) || Number(code) > 255) errors.push(`${label}: "${code}" isn't an exit code (0-255)`);
        if (!OUTCOME.test(o)) errors.push(`${label}: exit ${code} → "${o}": outcome names use lowercase letters, digits, - and _`);
      }
    }
    if (n.type === 'gate') names(label, 'choice', n.choices);
    if (n.type === 'end' && n.outcome !== undefined && !OUTCOME.test(n.outcome)) errors.push(`${label}: outcome names use lowercase letters, digits, - and _`);
    if (n.type === 'parallel') {
      if (!Array.isArray(n.steps) || !n.steps.length) errors.push(`${label}: pick the steps it runs at once`);
      for (const b of n.steps ?? []) {
        const s = wf.nodes.find((x) => x.id === b);
        if (!s) errors.push(`${label}: runs "${b}", which isn't a step`);
        else if (s.type !== 'skill' && s.type !== 'command') errors.push(`${label}: runs ${s.title || b}; only Skill and Command steps run in parallel`);
        else if (s.type === 'skill' && !s.readOnly && s.session !== 'fresh') errors.push(`${label}: runs ${s.title || b}, a builder step; steps run in parallel must start fresh`);
      }
      if (n.steps?.length === 1) warnings.push(`${label}: runs only one step`);
    }
    if (n.type === 'workflow') {
      if (!n.workflow || !WORKFLOW_NAME.test(n.workflow)) errors.push(`${label}: pick the workflow it runs`);
      else if (n.workflow === wf.name) errors.push(`${label}: a workflow can't run itself`);
      else if (ctx.root && !(n.workflow in workflowEnds)) warnings.push(`${label}: there's no workflow "${n.workflow}"`);
    }
    if (n.when && !decisions.has(n.when)) errors.push(`${label}: runs when "${n.when}", which isn't one of the workflow's decisions`);
    if (n.when && n.type === 'end') errors.push(`${label}: an End step can't depend on a decision`);
    if (n.type === 'command' && !n.run?.trim()) errors.push(`${label}: give the command to run`);
    if (n.type === 'gate' && n.file && (path.isAbsolute(n.file) || n.file.split(/[\\/]/).includes('..'))) {
      errors.push(`${label}: the file a gate shows must be inside the task's run folder`);
    }
  }
  if (!wf.start || !ids.has(wf.start)) errors.push('choose a start step');
  for (const e of wf.edges) {
    const from = ids.get(e.from);
    if (!from) errors.push(`an arrow starts at a missing step "${e.from}"`);
    if (!ids.has(e.to)) errors.push(`an arrow points to a missing step "${e.to}"`);
    if (from && from.type in STEP_TYPES && !stepOutcomes(from, workflowEnds).includes(e.on)) {
      const can = stepOutcomes(from, workflowEnds);
      errors.push(`arrow from ${from.title || from.id}: "${e.on}" isn't one of its outcomes (${can.join(', ') || 'none'})`);
    }
    if (e.max !== undefined && !(Number.isInteger(e.max) && e.max >= 1)) errors.push(`arrow ${e.from} → ${e.to}: max must be a whole number of at least 1`);
  }
  const seen = new Set();
  for (const e of wf.edges) {
    const k = `${e.from}:${e.on}`;
    if (seen.has(k)) errors.push(`${ids.get(e.from)?.title || e.from} has two "${e.on}" arrows; each outcome goes to one step`);
    seen.add(k);
  }
  if (errors.length) return { errors, warnings };

  // reachability
  // a Parallel step reaches the steps it runs
  const out = new Map(wf.nodes.map((n) => [n.id, [
    ...wf.edges.filter((e) => e.from === n.id),
    ...(n.type === 'parallel' ? (n.steps ?? []).map((to) => ({ from: n.id, to, on: 'runs' })) : []),
  ]]));
  const reach = new Set([wf.start]);
  const stack = [wf.start];
  while (stack.length) {
    for (const e of out.get(/** @type {string} */ (stack.pop())) ?? []) if (!reach.has(e.to)) reach.add(e.to), stack.push(e.to);
  }
  for (const n of wf.nodes) if (!reach.has(n.id)) warnings.push(`${n.title || n.id} can't be reached from the start`);
  for (const d of decisions) {
    if (!wf.nodes.some((n) => n.decides?.includes(d))) warnings.push(`no step decides "${d}", so the steps that depend on it never run`);
  }
  if (!wf.nodes.some((n) => n.type === 'end' && reach.has(n.id))) warnings.push('no End step is reachable');
  for (const n of wf.nodes) {
    // a step a Parallel step runs needs no arrows: the Parallel step goes on
    if (n.type === 'end' || branches.has(n.id)) continue;
    // an outcome without an arrow is allowed: the run waits for a person there
    if (!wf.edges.some((e) => e.from === n.id)) errors.push(`${n.title || n.id} has no arrows out`);
  }

  // Every loop needs a capped arrow, unless a person is in it: a loop through a gate waits for
  // someone each time round. So look for loops among the steps that run on their own.
  const auto = { ...wf, nodes: wf.nodes.filter((n) => n.type !== 'gate'), edges: wf.edges.filter((e) => ids.get(e.from)?.type !== 'gate' && ids.get(e.to)?.type !== 'gate') };
  for (const comp of loops(auto)) {
    const inside = auto.edges.filter((e) => comp.has(e.from) && comp.has(e.to));
    if (!inside.some((e) => e.max)) {
      const names = [...comp].map((id) => ids.get(id)?.title || id).join(', ');
      errors.push(`the loop through ${names} has no limit: set "max" on one of its arrows`);
    }
  }
  return { errors, warnings };
}

/** Strongly connected components with a cycle. @param {Workflow} wf @returns {Set<string>[]} */
function loops(wf) {
  let i = 0;
  /** @type {Map<string, number>} */ const index = new Map();
  /** @type {Map<string, number>} */ const low = new Map();
  /** @type {string[]} */ const stack = [];
  const on = new Set();
  /** @type {Set<string>[]} */ const out = [];
  /** @param {string} v */
  const visit = (v) => {
    index.set(v, i);
    low.set(v, i++);
    stack.push(v);
    on.add(v);
    for (const e of wf.edges.filter((x) => x.from === v)) {
      if (!index.has(e.to)) {
        visit(e.to);
        low.set(v, Math.min(/** @type {number} */ (low.get(v)), /** @type {number} */ (low.get(e.to))));
      } else if (on.has(e.to)) low.set(v, Math.min(/** @type {number} */ (low.get(v)), /** @type {number} */ (index.get(e.to))));
    }
    if (low.get(v) === index.get(v)) {
      const comp = new Set();
      let w;
      do {
        w = /** @type {string} */ (stack.pop());
        on.delete(w);
        comp.add(w);
      } while (w !== v);
      if (comp.size > 1 || wf.edges.some((e) => e.from === v && e.to === v)) out.push(comp);
    }
  };
  for (const n of wf.nodes) if (!index.has(n.id)) visit(n.id);
  return out;
}
