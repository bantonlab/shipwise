// Shared diagram pieces for both modes: the step node, arrows, and workflow → React Flow mapping.
import { Handle, MarkerType, Position } from '@xyflow/react';
import { memo } from 'react';
import { Icon } from './ui.jsx';

// review is how a read-only Skill step looks (and a palette preset for one)
export const TYPE_META = {
  skill: { label: 'Skill', icon: 'skill', hint: 'One Claude run with skills and/or a prompt' },
  review: { label: 'Review', icon: 'review', hint: 'A fresh, read-only Claude run over the changes so far' },
  command: { label: 'Command', icon: 'command', hint: 'A shell command, such as the tests' },
  parallel: { label: 'Parallel', icon: 'parallel', hint: 'Runs several steps at once' },
  workflow: { label: 'Workflow', icon: 'workflow', hint: 'Runs another workflow inside this run' },
  gate: { label: 'Gate', icon: 'gate', hint: 'Waits for a person to approve, request changes or pick a choice' },
  end: { label: 'End', icon: 'end', hint: 'The run is done' },
};

export const OUTCOME_LABEL = { pass: 'pass', fail: 'fail', approved: 'approved', changes: 'changes' };

// a copy of engine/workflow.js STEP_TYPES outcomes and stepOutcomes (that file imports node:fs)
const BASE_OUTCOMES = { skill: ['pass', 'fail'], command: ['pass', 'fail'], parallel: ['pass', 'fail'], workflow: ['pass', 'fail'], gate: ['approved', 'changes'], end: [] };
/** Names a step's own outcomes and a gate's choices can't take. */
export const RESERVED_OUTCOMES = ['pass', 'fail', 'approved', 'changes', 'retry', 'skipped'];

/**
 * The outcomes a step's arrows can take: its type's, plus its own `outcomes`, the outcomes its
 * `exits` name, a gate's `choices`, a Workflow step's End outcomes, and `skipped` for a step with `when`.
 * @param {object} n @param {Record<string, string[]>} [workflowEnds] each workflow's End outcomes (catalog.workflowEnds)
 */
export function stepOutcomes(n, workflowEnds = {}) {
  const own = [
    ...(n.type === 'skill' || n.type === 'command' ? Object.keys(n.outcomes ?? {}) : []),
    ...(n.type === 'command' ? Object.values(n.exits ?? {}) : []),
    ...(n.type === 'gate' ? Object.keys(n.choices ?? {}) : []),
    ...(n.type === 'workflow' && n.workflow ? workflowEnds?.[n.workflow] ?? [] : []),
    ...(n.when && n.type !== 'end' ? ['skipped'] : []),
  ];
  return [...new Set([...(BASE_OUTCOMES[n.type] ?? []), ...own])];
}

/** The look of a step: a read-only Skill step is a review. */
export const stepKind = (s) => (s.type === 'skill' && s.readOnly ? 'review' : s.type);

/** One line under the title that says what the step does. */
export function stepSummary(s) {
  switch (s.type) {
    case 'skill': {
      const skills = [...(s.skills ?? []), ...(s.skill ? [s.skill] : [])];
      return [skills.length ? skills.join(', ') : 'prompt only', s.readOnly ? null : s.session === 'fresh' ? 'fresh' : 'builder'].filter(Boolean).join(' · ');
    }
    case 'command': return s.run || 'no command';
    case 'parallel': return s.steps?.length ? `runs ${s.steps.length} step${s.steps.length === 1 ? '' : 's'} at once` : 'no steps picked';
    case 'workflow': return s.workflow ? `runs ${s.workflow}` : 'no workflow picked';
    case 'gate': return 'waits for you';
    case 'end': return s.keep ? 'keeps the run folder' : 'removes the run folder';
    default: return '';
  }
}

const count = (n, one) => `${n} ${one}${n === 1 ? '' : 's'}`;

/** Extras under the summary: own outcomes, exits, choices, limits. */
export function stepExtras(s) {
  const own = Object.keys(s.outcomes ?? {}).length;
  const exits = Object.keys(s.exits ?? {}).length;
  const choices = Object.keys(s.choices ?? {});
  return [
    (s.type === 'skill' || s.type === 'command') && own ? count(own, 'outcome') : null,
    s.type === 'command' && exits ? count(exits, 'exit') : null,
    s.type === 'gate' && choices.length ? `or ${choices.join(' / ')}` : null,
    s.type === 'end' && s.outcome ? `ends ${s.outcome}` : null,
    s.timeout ? `${s.timeout}s` : null,
    s.retries ? `retries ${s.retries}` : null,
  ].filter(Boolean).join(' · ');
}

const STATUS_TEXT = { done: 'done', running: 'running', waiting: 'waiting on you', stuck: 'needs you', current: 'stopped here', skipped: 'skipped' };

export const StepNode = memo(function StepNode({ data, selected }) {
  const { step, isStart, status, problem } = data;
  if (!step) return null;
  const kind = stepKind(step);
  const meta = TYPE_META[kind] ?? TYPE_META.skill;
  const extras = stepExtras(step);
  return (
    <div className={`step type-${kind} ${status ? `st-${status}` : ''} ${selected ? 'is-selected' : ''} ${problem ? 'has-problem' : ''}`}>
      {['t', 'r', 'b', 'l'].map((id) => (
        <Handle key={id} id={id} type="source" position={{ t: Position.Top, r: Position.Right, b: Position.Bottom, l: Position.Left }[id]} />
      ))}
      <div className="step-top">
        <span className="step-icon"><Icon name={meta.icon} size={14} /></span>
        <span className="step-title">{step.title || step.id}</span>
        {isStart && <span className="step-start" title="Start step"><Icon name="flag" size={12} /></span>}
        {status === 'running' && <span className="spinner" aria-hidden />}
        {status === 'done' && <span className="step-done"><Icon name="check" size={13} /></span>}
      </div>
      {step.when && <div className="step-when" title={`Runs only when "${step.when}" was decided`}>if {step.when}</div>}
      <div className="step-sub">{status && STATUS_TEXT[status] && status !== 'done' ? STATUS_TEXT[status] : stepSummary(step) || meta.label}</div>
      {extras && <div className="step-extra">{extras}</div>}
    </div>
  );
});

export const nodeTypes = { step: StepNode };

/** Default position for steps the layout file doesn't place. */
export function fallbackPosition(i) {
  return { x: (i % 3) * 280, y: Math.floor(i / 3) * 130 };
}

/** Pick sides for an arrow from where the two boxes are. */
function sides(a, b) {
  if (!a || !b) return ['b', 't'];
  const dy = b.y - a.y;
  const dx = b.x - a.x;
  if (dy > 50) return ['b', 't'];
  if (dy < -50) return dx >= -40 ? ['r', 'r'] : ['l', 'l'];
  // same row: rightward arrows go side to side; leftward ones loop underneath, so a pair of
  // arrows between two boxes (A → B and B → A) don't sit on top of each other
  return dx >= 0 ? ['r', 'l'] : ['b', 'b'];
}

/**
 * React Flow edges for a workflow: its arrows, plus a dashed "runs" line from each Parallel step
 * to each step it runs (drawn only: not arrows, so they can't be selected and aren't saved).
 * @param {object} wf @param {Record<string, {x:number,y:number}>} pos @param {{ taken?: Set<string>, selected?: string | null, dim?: boolean }} opts
 */
export function toEdges(wf, pos, opts = {}) {
  return [...arrows(wf, pos, opts), ...runsLinks(wf, pos)];
}

/** Ids of the drawn-only lines from a Parallel step to its steps. */
export const isRunsLink = (id) => id.startsWith('runs:');

function runsLinks(wf, pos) {
  const ids = new Set(wf.nodes.map((n) => n.id));
  return wf.nodes.filter((n) => n.type === 'parallel').flatMap((n) => (n.steps ?? []).filter((to) => ids.has(to) && to !== n.id).map((to) => {
    const [sh, th] = sides(pos[n.id], pos[to]);
    return {
      id: `runs:${n.id}>${to}`,
      source: n.id,
      target: to,
      sourceHandle: sh,
      targetHandle: th,
      type: 'smoothstep',
      label: 'runs',
      className: 'arrow runs-link',
      selectable: false,
      deletable: false,
      focusable: false,
      markerEnd: { type: MarkerType.Arrow, width: 12, height: 12, color: 'var(--teal)' },
      pathOptions: { offset: 18, borderRadius: 10 },
      labelBgPadding: [4, 1],
      labelBgBorderRadius: 5,
    };
  }));
}

function arrows(wf, pos, opts) {
  return wf.edges.map((e, i) => {
    const id = edgeId(e, i);
    const [sh, th] = sides(pos[e.from], pos[e.to]);
    const taken = opts.taken?.has(`${e.from}->${e.to}`);
    const tone = e.on === 'pass' || e.on === 'approved' ? 'ok' : e.on === 'fail' ? 'bad' : 'warn';
    return {
      id,
      source: e.from,
      target: e.to,
      sourceHandle: sh,
      targetHandle: th,
      type: 'smoothstep',
      label: `${OUTCOME_LABEL[e.on] ?? e.on}${e.max ? ` · max ${e.max}` : ''}`,
      className: `arrow tone-${tone} ${taken ? 'taken' : ''} ${opts.dim && !taken ? 'dim' : ''}`,
      selected: opts.selected === id,
      markerEnd: { type: MarkerType.ArrowClosed, width: 14, height: 14, color: `var(--arrow-${tone})` },
      pathOptions: { offset: 24, borderRadius: 10 },
      labelBgPadding: [5, 2],
      labelBgBorderRadius: 5,
      data: { index: i },
    };
  });
}

export const edgeId = (e, i) => `${i}:${e.from}>${e.to}:${e.on}`;
