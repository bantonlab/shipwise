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
 *            paths to files or folders of instructions. Builder
 *            steps resume one session; fresh steps start clean;
 *            read-only steps review. `changes: true` points the
 *            step at the change set so far.
 *   command  a shell command, e.g. the tests                     pass | fail (non-zero exit)
 *   gate     waits for a person (sgb approve / changes, or the   approved | changes
 *            gate node in the editor); the decision is kept with
 *            the run, never in a markdown file. A gate takes
 *            "request changes" only if it has a changes arrow.
 *   end      the run is done
 * When a step's outcome has no arrow, the run waits for a person, like a gate.
 * An arrow may set `max`: how many times a run may take it. Every loop needs one.
 *
 * Each step's feedback goes to the next step's prompt. The workflow can name decisions
 * (`decisions: { name: "when it applies" }`): a Skill step with `decides: [name]` makes them, and
 * a step with `when: name` is skipped (as if it passed, or was approved) unless one was made.
 */
import fs from 'node:fs';
import path from 'node:path';
import { DIR, NAME, PKG, SgbError, insideDir } from './paths.js';

export const STEP_TYPES = /** @type {const} */ ({
  skill: { outcomes: ['pass', 'fail'], label: 'Skill' },
  command: { outcomes: ['pass', 'fail'], label: 'Command' },
  gate: { outcomes: ['approved', 'changes'], label: 'Gate' },
  end: { outcomes: [], label: 'End' },
});

/**
 * @typedef {{
 *   id: string, type: keyof typeof STEP_TYPES, title?: string, when?: string,
 *   skills?: string[], skill?: string, prompt?: string, session?: 'builder' | 'fresh', readOnly?: boolean,
 *   changes?: boolean, decides?: string[], tools?: string[], model?: string,
 *   run?: string,
 *   file?: string, message?: string,
 *   keep?: boolean
 * }} Step
 * @typedef {{ from: string, to: string, on: string, max?: number }} Arrow
 * @typedef {{
 *   name?: string, description?: string, start: string, nodes: Step[], edges: Arrow[],
 *   decisions?: Record<string, string>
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
      for (const d of n.decides ?? []) if (!decisions.has(d)) errors.push(`${label}: decides "${d}", which isn't one of the workflow's decisions`);
    } else if (n.decides?.length) errors.push(`${label}: only Skill steps can make decisions`);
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
  for (const d of decisions) {
    if (!wf.nodes.some((n) => n.decides?.includes(d))) warnings.push(`no step decides "${d}", so the steps that depend on it never run`);
  }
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
