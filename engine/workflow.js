// @ts-check
/**
 * Workflows: the graph the engine runs, stored as files in the target repo.
 *
 *   sgb-orchestrator/workflows/<name>.json         steps and arrows (what runs)
 *   sgb-orchestrator/workflows/<name>.layout.json  node positions (only the editor reads it,
 *                                                  so moving a box never shows up in a logic diff)
 *
 * A repo without workflows/default.json uses the package's templates/workflows/default.json.
 * A task runs the workflow named in its spec.md frontmatter (`workflow: <name>`), else default.
 *
 * Step types and the outcomes their arrows can take:
 *   skill    one `claude -p` run, optionally with a skill       pass | fail (reported blocked)
 *   review   parallel review skills, an adjudicator, fixes       pass | fail (escalation, dispute, round cap)
 *   command  a shell command, e.g. the tests                     pass | fail (non-zero exit)
 *   gate     waits for a person (sgb approve / changes, or the   approved | changes
 *            gate node in the editor)
 *   end      the run is done
 * When a step's outcome has no arrow, the run waits for a person, like a gate.
 * An arrow may set `max`: how many times a run may take it. Every loop needs one.
 */
import fs from 'node:fs';
import path from 'node:path';
import { DIR, PKG, SgbError, TASK_NAME, insideDir } from './paths.js';

export const STEP_TYPES = /** @type {const} */ ({
  skill: { outcomes: ['pass', 'fail'], label: 'Skill' },
  review: { outcomes: ['pass', 'fail'], label: 'Review' },
  command: { outcomes: ['pass', 'fail'], label: 'Command' },
  gate: { outcomes: ['approved', 'changes'], label: 'Gate' },
  end: { outcomes: [], label: 'End' },
});

/**
 * @typedef {{
 *   id: string, type: keyof typeof STEP_TYPES, title?: string,
 *   skill?: string, prompt?: string, session?: 'builder' | 'fresh', readOnly?: boolean,
 *   bundles?: 'auto' | string[], rounds?: number,
 *   run?: string,
 *   file?: string, key?: string, approve?: string, changes?: string, message?: string,
 *   commit?: boolean
 * }} Step
 * @typedef {{ from: string, to: string, on: string, max?: number }} Arrow
 * @typedef {{ name?: string, description?: string, start: string, nodes: Step[], edges: Arrow[] }} Workflow
 * @typedef {Record<string, { x: number, y: number }>} Layout
 */

export const WORKFLOW_NAME = TASK_NAME;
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
  const { errors } = validateWorkflow(workflow, { skills: listSkills(root) });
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

/** Review bundles from config.json. @param {string} root */
export function listBundles(root) {
  try {
    return Object.keys(readJson(path.join(root, DIR, 'config.json')).bundles ?? {});
  } catch {
    return [];
  }
}

/**
 * Check a workflow. Errors stop it from saving or running; warnings are shown in the editor.
 * @param {Workflow} wf @param {{ skills?: string[] }} [ctx]
 */
export function validateWorkflow(wf, ctx = {}) {
  /** @type {string[]} */
  const errors = [];
  /** @type {string[]} */
  const warnings = [];
  if (!wf || !Array.isArray(wf.nodes) || !Array.isArray(wf.edges)) return { errors: ['a workflow needs "nodes" and "edges" lists'], warnings };
  /** @type {Map<string, Step>} */
  const ids = new Map();
  for (const n of wf.nodes) {
    const label = n.title || n.id;
    if (!n.id || !/^[a-z0-9][a-z0-9_-]*$/.test(n.id)) errors.push(`step "${n.id}": ids use lowercase letters, digits, - and _`);
    if (ids.has(n.id)) errors.push(`two steps have the id "${n.id}"`);
    ids.set(n.id, n);
    if (!(n.type in STEP_TYPES)) {
      errors.push(`${label}: unknown step type "${n.type}"`);
      continue;
    }
    if (n.type === 'skill' && !n.skill && !n.prompt?.trim()) errors.push(`${label}: pick a skill or write a prompt`);
    if (n.type === 'skill' && n.skill && ctx.skills && !ctx.skills.includes(n.skill)) warnings.push(`${label}: skill "${n.skill}" isn't in .claude/skills/`);
    if (n.type === 'command' && !n.run?.trim()) errors.push(`${label}: give the command to run`);
    if (n.type === 'review' && n.rounds !== undefined && !(Number.isInteger(n.rounds) && n.rounds >= 1 && n.rounds <= 10)) errors.push(`${label}: review rounds must be 1 to 10`);
    if (n.type === 'review' && Array.isArray(n.bundles) && !n.bundles.length) errors.push(`${label}: choose at least one review bundle, or "auto"`);
    if (n.type === 'gate') {
      if (!n.file?.trim() || !n.key?.trim() || !n.approve?.trim()) errors.push(`${label}: a gate needs a file, a frontmatter key and the approved value`);
      if (n.file && (path.isAbsolute(n.file) || n.file.split(/[\\/]/).includes('..'))) errors.push(`${label}: the gate file must be inside the task folder`);
    }
  }
  if (!wf.start || !ids.has(wf.start)) errors.push('choose a start step');
  for (const e of wf.edges) {
    const from = ids.get(e.from);
    if (!from) errors.push(`an arrow starts at a missing step "${e.from}"`);
    if (!ids.has(e.to)) errors.push(`an arrow points to a missing step "${e.to}"`);
    if (from && from.type in STEP_TYPES && !/** @type {readonly string[]} */ (STEP_TYPES[from.type].outcomes).includes(e.on)) {
      errors.push(`arrow from ${from.title || from.id}: "${e.on}" isn't an outcome of a ${from.type} step (use ${STEP_TYPES[from.type].outcomes.join(' or ') || 'none'})`);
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
  const out = new Map(wf.nodes.map((n) => [n.id, wf.edges.filter((e) => e.from === n.id)]));
  const reach = new Set([wf.start]);
  const stack = [wf.start];
  while (stack.length) {
    for (const e of out.get(/** @type {string} */ (stack.pop())) ?? []) if (!reach.has(e.to)) reach.add(e.to), stack.push(e.to);
  }
  for (const n of wf.nodes) if (!reach.has(n.id)) warnings.push(`${n.title || n.id} can't be reached from the start`);
  if (!wf.nodes.some((n) => n.type === 'end' && reach.has(n.id))) warnings.push('no End step is reachable');
  for (const n of wf.nodes) {
    if (n.type === 'end') continue;
    const have = new Set((out.get(n.id) ?? []).map((e) => e.on));
    const missing = STEP_TYPES[n.type].outcomes.filter((o) => !have.has(o));
    // an outcome without an arrow is allowed: the run waits for a person there
    if (missing.length === STEP_TYPES[n.type].outcomes.length) errors.push(`${n.title || n.id} has no arrows out`);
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

/** The workflow a task runs: `workflow:` in its spec.md frontmatter, else default. @param {string} dir */
export function taskWorkflowName(dir) {
  try {
    const m = fs.readFileSync(path.join(dir, 'spec.md'), 'utf8').match(/^---\n([\s\S]*?)\n---/);
    const line = m?.[1].split('\n').find((l) => l.startsWith('workflow:'));
    const name = line?.slice('workflow:'.length).trim();
    return name && WORKFLOW_NAME.test(name) ? name : 'default';
  } catch {
    return 'default';
  }
}
