// Shared diagram pieces for both modes: the step node, arrows, and workflow → React Flow mapping.
import { Handle, MarkerType, Position } from '@xyflow/react';
import { memo } from 'react';
import { Icon } from './ui.jsx';

// review is how a read-only Skill step looks (and a palette preset for one)
export const TYPE_META = {
  skill: { label: 'Skill', icon: 'skill', hint: 'One Claude run with skills and/or a prompt' },
  review: { label: 'Review', icon: 'review', hint: 'A fresh, read-only Claude run over the changes so far' },
  command: { label: 'Command', icon: 'command', hint: 'A shell command, such as the tests' },
  gate: { label: 'Gate', icon: 'gate', hint: 'Waits for a person to approve or request changes' },
  end: { label: 'End', icon: 'end', hint: 'The run is done' },
};

export const OUTCOME_LABEL = { pass: 'pass', fail: 'fail', approved: 'approved', changes: 'changes' };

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
    case 'gate': return 'waits for you';
    case 'end': return s.keep ? 'keeps the run folder' : 'removes the run folder';
    default: return '';
  }
}

const STATUS_TEXT = { done: 'done', running: 'running', waiting: 'waiting on you', stuck: 'needs you', current: 'stopped here', skipped: 'skipped' };

export const StepNode = memo(function StepNode({ data, selected }) {
  const { step, isStart, status, problem } = data;
  if (!step) return null;
  const kind = stepKind(step);
  const meta = TYPE_META[kind] ?? TYPE_META.skill;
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
 * React Flow edges for a workflow.
 * @param {object} wf @param {Record<string, {x:number,y:number}>} pos @param {{ taken?: Set<string>, selected?: string | null, dim?: boolean }} opts
 */
export function toEdges(wf, pos, opts = {}) {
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
