/**
 * How workflows look on the canvas: a card per node and a labelled edge per transition, used
 * both by the editor and by the read-only view of a run. Also converts between the saved flow
 * and React Flow's nodes and edges.
 */
import * as xyflow from '@xyflow/react';
import {
  Bot, CheckCircle2, Circle, CircleAlert, CircleDot, Flag, Hand, Layers, Loader2, Play, SquareTerminal,
} from 'lucide-react';
import { cx } from '../lib.js';

// @xyflow/react exports a Handle type as well as the component; TypeScript picks the type for
// a named import in JavaScript, so the components come from the namespace
const { BaseEdge, EdgeLabelRenderer, Position, getSmoothStepPath } = xyflow;
const Handle = /** @type {import('react').FC<{ type: 'source' | 'target', position: any }>} */ (/** @type {any} */ (xyflow).Handle);

/**
 * How each node kind looks.
 *
 * @type {Record<string, { label: string, icon: any, tile: string }>}
 */
export const KIND_META = {
  start: { label: 'Start', icon: Play, tile: 'bg-zinc-100 text-zinc-600 dark:bg-white/8 dark:text-zinc-300' },
  agent: { label: 'Agent', icon: Bot, tile: 'bg-accent-soft text-accent' },
  parallel: { label: 'Parallel', icon: Layers, tile: 'bg-violet-50 text-violet-600 dark:bg-violet-500/15 dark:text-violet-300' },
  command: { label: 'Command', icon: SquareTerminal, tile: 'bg-sky-50 text-sky-600 dark:bg-sky-500/15 dark:text-sky-300' },
  gate: { label: 'Your review', icon: Hand, tile: 'bg-amber-50 text-amber-600 dark:bg-amber-500/15 dark:text-amber-300' },
  end: { label: 'End', icon: Flag, tile: 'bg-emerald-50 text-emerald-600 dark:bg-emerald-500/15 dark:text-emerald-300' },
};

/** The colour of each edge outcome. */
const OUTCOME_TONE = /** @type {Record<string, string>} */ ({
  pass: 'text-success bg-success-soft border-success/25',
  approved: 'text-success bg-success-soft border-success/25',
  fail: 'text-danger bg-danger-soft border-danger/25',
  changes: 'text-warning bg-warning-soft border-warning/30',
});

/**
 * What a node card says under its title.
 *
 * @param {any} node - The flow node.
 * @param {Map<string, any>} byId - Every node, by id, for naming the one it continues.
 * @returns {import('react').ReactNode} The lines.
 */
function details(node, byId) {
  const chip = 'inline-flex items-center rounded-md border border-border bg-surface px-1.5 py-px text-[11px] text-muted';
  switch (node.kind) {
    case 'agent': {
      const context = node.context ?? 'fresh';
      const label = context === 'continue'
        ? `Continues ${byId.get(node.from)?.title ?? node.from ?? '?'}`
        : context === 'handoff' ? 'Fresh, with handoff' : 'Fresh context';
      return (
        <div className="flex flex-wrap gap-1">
          <span className={cx(chip, context === 'continue' && 'border-accent/30 text-accent bg-accent-soft')}>{label}</span>
          {node.skill && <span className={chip}>{node.skill}</span>}
          {node.decides && <span className={chip}>decides</span>}
        </div>
      );
    }
    case 'parallel': {
      const count = node.agents?.length ?? 0;
      return (
        <div className="flex flex-wrap gap-1">
          <span className={chip}>{count} agent{count === 1 ? '' : 's'}</span>
          {node.verify && <span className={chip}>{node.verify.votes} skeptics each</span>}
        </div>
      );
    }
    case 'command':
      return <code className="block truncate font-mono text-[11.5px] text-muted">{node.run || 'no command yet'}</code>;
    case 'gate':
      return <p className="line-clamp-2 text-[12px] leading-snug text-muted">{withChips(firstLine(node.question)) || 'No question yet'}</p>;
    case 'start':
      return <p className="text-[12px] text-muted">The task from /shipwise</p>;
    default:
      return null;
  }
}

/**
 * The first line of a text.
 *
 * @param {string | undefined} text - The text.
 * @returns {string} The line.
 */
function firstLine(text) {
  return String(text ?? '').split('\n').find((line) => line.trim()) ?? '';
}

/**
 * A text with its {{placeholders}} shown as small chips.
 *
 * @param {string} text - The text.
 * @returns {import('react').ReactNode[]} The pieces.
 */
export function withChips(text) {
  return text.split(/(\{\{\s*[\w.]+\s*\}\})/).filter(Boolean).map((piece, index) => {
    const name = piece.match(/^\{\{\s*([\w.]+)\s*\}\}$/)?.[1];
    return name
      ? <span key={index} className="mx-px rounded bg-accent-soft px-1 font-mono text-[10.5px] text-accent">{name}</span>
      : piece;
  });
}

/**
 * Frames a flow in the canvas at a zoom where its cards stay readable: the whole flow when it
 * fits, otherwise its top, or the node to keep in view.
 *
 * @param {any} flow - The flow.
 * @param {HTMLElement | null} el - The canvas's box.
 * @param {(viewport: { x: number, y: number, zoom: number }) => void} setViewport - React
 *   Flow's.
 * @param {string | null} [focus] - A node to keep in view.
 */
export function frame(flow, el, setViewport, focus = null) {
  if (!el || !flow.nodes.length) return;
  const xs = flow.nodes.map((/** @type {any} */ n) => n.x ?? 0);
  const ys = flow.nodes.map((/** @type {any} */ n) => n.y ?? 0);
  const minX = Math.min(...xs);
  const minY = Math.min(...ys);
  const width = Math.max(...xs) + 260 - minX;
  const height = Math.max(...ys) + 90 - minY;
  const { clientWidth: w, clientHeight: h } = el;
  const fit = Math.min((w - 160) / width, (h - 120) / height);
  const zoom = Math.max(0.7, Math.min(1, fit));
  const x = (w - width * zoom) / 2 - minX * zoom;
  let y = (h - height * zoom) / 2 - minY * zoom;
  if (fit < 0.7) {
    y = 56 - minY * zoom;
    const target = flow.nodes.find((/** @type {any} */ n) => n.id === focus);
    if (target) y = Math.min(y, h * 0.45 - (target.y ?? 0) * zoom);
    y = Math.max(y, h - 56 - (minY + height) * zoom);
  }
  setViewport({ x, y, zoom });
}

/**
 * The icon for a node's state in a run.
 *
 * @param {object} props - Its props.
 * @param {string} props.state - done, running, waiting, stuck or idle.
 * @returns {import('react').ReactNode} The icon.
 */
function StateIcon({ state }) {
  if (state === 'done') return <CheckCircle2 size={15} className="text-success" />;
  if (state === 'running') return <Loader2 size={15} className="animate-spin text-accent" />;
  if (state === 'waiting') return <CircleDot size={15} className="text-warning" />;
  if (state === 'stuck') return <CircleAlert size={15} className="text-danger" />;
  return <Circle size={15} className="text-subtle" />;
}

/**
 * A node on the canvas.
 *
 * @param {object} props - React Flow's props.
 * @param {any} props.data - { node, byId, problems?, state?, visits? }.
 * @param {boolean} [props.selected] - Whether it's selected.
 * @returns {import('react').ReactNode} The card.
 */
export function FlowNodeCard({ data, selected }) {
  const { node, byId, problems, state, visits } = data;
  const meta = KIND_META[node.kind] ?? KIND_META.agent;
  const Icon = meta.icon;
  const compact = node.kind === 'start' || node.kind === 'end';
  const ring = {
    running: 'border-accent pulse-ring',
    waiting: 'border-warning',
    stuck: 'border-danger',
    done: 'border-success/50',
  }[/** @type {string} */ (state)] ?? '';

  return (
    <div
      className={cx(
        'group relative rounded-xl border bg-panel shadow-[var(--shadow)] transition-all',
        compact ? 'w-[200px]' : 'w-[260px]',
        selected ? 'border-accent ring-3 ring-[var(--ring)]' : 'border-border hover:border-border-strong',
        ring,
        state === 'idle' && 'opacity-55',
      )}
    >
      {node.kind !== 'start' && <Handle type="target" position={Position.Top} />}
      <div className="flex items-start gap-3 p-3.5">
        <div className={cx('grid size-8 shrink-0 place-items-center rounded-lg', meta.tile)}>
          <Icon size={16} strokeWidth={2} />
        </div>
        <div className="min-w-0 flex-1 space-y-1.5">
          <div className="flex items-center gap-2">
            <div className="min-w-0 flex-1">
              <div className="truncate text-[13.5px] font-semibold leading-tight">{node.title || node.id}</div>
              <div className="text-[11px] text-subtle">{meta.label}</div>
            </div>
            {state && <StateIcon state={state} />}
            {!state && problems > 0 && (
              <span className="size-2 rounded-full bg-danger" title={`${problems} problem${problems === 1 ? '' : 's'}`} />
            )}
          </div>
          {details(node, byId)}
        </div>
      </div>
      {visits > 1 && (
        <span className="absolute -right-2 -top-2 rounded-full border border-border bg-panel px-1.5 text-[10.5px] font-semibold text-muted shadow-[var(--shadow)]">
          ×{visits}
        </span>
      )}
      {node.kind !== 'end' && <Handle type="source" position={Position.Bottom} />}
    </div>
  );
}

/**
 * An edge, with its outcome as a label unless it's a plain "next".
 *
 * @param {any} props - React Flow's edge props.
 * @returns {import('react').ReactNode} The edge.
 */
export function OutcomeEdge(props) {
  const { id, sourceX, sourceY, targetX, targetY, sourcePosition, targetPosition, data, selected, markerEnd } = props;
  const [path, labelX, labelY] = getSmoothStepPath({
    sourceX, sourceY, targetX, targetY, sourcePosition, targetPosition, borderRadius: 14, offset: 24,
  });
  const on = data?.on ?? 'next';
  const label = on === 'next' ? null : `${on}${data?.max ? ` · max ${data.max}` : ''}`;

  return (
    <>
      <BaseEdge id={id} path={path} markerEnd={markerEnd} />
      {(label || selected) && (
        <EdgeLabelRenderer>
          <div
            className={cx(
              'nodrag nopan pointer-events-auto absolute rounded-full border px-2 py-px text-[11px] font-medium shadow-[var(--shadow)]',
              OUTCOME_TONE[on] ?? 'text-muted bg-panel border-border',
              selected && 'ring-3 ring-[var(--ring)]',
            )}
            style={{ transform: `translate(-50%, -50%) translate(${labelX}px, ${labelY}px)` }}
          >
            {label ?? 'next'}
          </div>
        </EdgeLabelRenderer>
      )}
    </>
  );
}

export const NODE_TYPES = { flow: FlowNodeCard };
export const EDGE_TYPES = { outcome: OutcomeEdge };

/**
 * React Flow's nodes for a flow.
 *
 * @param {any} flow - The flow.
 * @param {(node: any) => object} [extra] - More data for each node.
 * @returns {any[]} The nodes.
 */
export function toRfNodes(flow, extra = () => ({})) {
  const byId = new Map(flow.nodes.map((/** @type {any} */ node) => [node.id, node]));
  return flow.nodes.map((/** @type {any} */ node) => ({
    id: node.id,
    type: 'flow',
    position: { x: node.x ?? 0, y: node.y ?? 0 },
    data: { node, byId, ...extra(node) },
  }));
}

/**
 * React Flow's edges for a flow.
 *
 * @param {any} flow - The flow.
 * @param {(edge: any) => object} [extra] - More props for each edge.
 * @returns {any[]} The edges.
 */
export function toRfEdges(flow, extra = () => ({})) {
  return flow.edges.map((/** @type {any} */ edge) => ({
    id: edge.id,
    source: edge.from,
    target: edge.to,
    type: 'outcome',
    data: { on: edge.on, max: edge.max },
    markerEnd: { type: 'arrowclosed', width: 16, height: 16, color: 'var(--border-strong)' },
    ...extra(edge),
  }));
}
