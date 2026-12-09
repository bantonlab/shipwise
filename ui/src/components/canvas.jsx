/**
 * How workflows look on the canvas: a card per node and a labelled edge per transition, used
 * both by the editor and by the read-only view of a run. Also converts between the saved flow
 * and React Flow's nodes and edges.
 */
import * as xyflow from '@xyflow/react';
import {
  Bot, CheckCircle2, Circle, CircleAlert, CircleDot, Flag, Hand, Layers, Loader2, Play, SquareTerminal,
} from 'lucide-react';
import { useEffect } from 'react';
import { skillsOf } from '../flow.js';
import { cx } from '../lib.js';

// @xyflow/react exports a Handle type as well as the component; TypeScript picks the type for
// a named import in JavaScript, so the components come from the namespace
const {
  Background, BackgroundVariant, BaseEdge, EdgeLabelRenderer, getSmoothStepPath, useUpdateNodeInternals,
} = xyflow;
/**
 * A handle's props, as this file uses them.
 *
 * @typedef {object} HandleProps
 * @property {'source' | 'target'} type - Its type; with loose connections, either end works.
 * @property {any} position - The side it's on.
 * @property {string} [id] - Its id: the side's name, or out:<outcome> for a branch tab.
 * @property {string} [className] - More classes.
 * @property {string} [title] - Its tooltip.
 * @property {import('react').ReactNode} [children] - What it shows.
 */
const Handle = /** @type {import('react').FC<HandleProps>} */ (/** @type {any} */ (xyflow).Handle);

/** The sides of a card, as React Flow names them; each has one connection point. */
const SIDES = /** @type {const} */ (['top', 'right', 'bottom', 'left']);

/** A card's width on the canvas: start and end are narrower. */
const CARD_WIDTH = { wide: 260, compact: 200 };
/** About how tall a card is, for keeping lines out from behind cards. */
const CARD_HEIGHT = 90;

/** A kind's icon box: the same for every kind, so the page stays monochrome. */
const TILE = 'border border-border bg-background text-muted';

/**
 * How each node kind looks.
 *
 * @type {Record<string, { label: string, icon: any, tile: string }>}
 */
export const KIND_META = {
  start: { label: 'Start', icon: Play, tile: TILE },
  agent: { label: 'Agent', icon: Bot, tile: TILE },
  parallel: { label: 'Parallel', icon: Layers, tile: TILE },
  command: { label: 'Command', icon: SquareTerminal, tile: TILE },
  gate: { label: 'Your review', icon: Hand, tile: TILE },
  end: { label: 'End', icon: Flag, tile: TILE },
};

/** The colour of each edge outcome's dot, on its label; the lines themselves stay neutral. */
const OUTCOME_COLOR = /** @type {Record<string, string>} */ ({
  pass: 'var(--success)',
  approved: 'var(--success)',
  fail: 'var(--danger)',
  changes: 'var(--warning)',
});

/** Outcomes that loop back for another try: their lines are dashed. */
const RETRY = new Set(['fail', 'changes']);

/**
 * What a node card says under its title.
 *
 * @param {any} node - The flow node.
 * @param {Map<string, any>} byId - Every node, by id, for naming the one it continues.
 * @returns {import('react').ReactNode} The lines.
 */
function details(node, byId) {
  const chip = 'inline-flex items-center rounded-sm border border-border px-1.5 py-px font-mono text-[10.5px] text-muted';
  switch (node.kind) {
    case 'agent': {
      const context = node.context ?? 'fresh';
      const label = context === 'continue'
        ? `Continues ${byId.get(node.from)?.title ?? node.from ?? '?'}`
        : context === 'handoff' ? 'Fresh, with handoff' : 'Fresh context';
      return (
        <div className="flex flex-wrap gap-1">
          <span className={cx(chip, context === 'continue' && 'border-accent/30 text-accent')}>{label}</span>
          {skillsOf(node).map((skill) => <span key={skill} className={chip}>{skill}</span>)}
          {node.decides && <span className={chip}>pass/fail</span>}
        </div>
      );
    }
    case 'parallel': {
      const count = node.agents?.length ?? 0;
      return (
        <div className="flex flex-wrap gap-1">
          <span className={chip}>{count} agent{count === 1 ? '' : 's'}</span>
          {node.verify && <span className={chip}>{node.verify.votes} {node.verify.votes === 1 ? 'skeptic' : 'skeptics'} each</span>}
        </div>
      );
    }
    case 'command':
      return <code className="block truncate font-mono text-[11px] text-muted"><span className="text-subtle">$ </span>{node.run || 'no command yet'}</code>;
    case 'gate':
      return <p className="line-clamp-2 text-[11.5px] leading-snug text-muted">{withChips(firstLine(node.question)) || 'No question yet'}</p>;
    case 'start':
      return <p className="text-[11.5px] text-muted">The task the run is given</p>;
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
      ? <span key={index} className="mx-px rounded-sm border border-accent/30 px-1 font-mono text-[10px] text-accent">{name}</span>
      : piece;
  });
}

/**
 * Frames a flow in the canvas at a zoom where its cards stay readable: centred and whole when
 * it fits, otherwise zoomed out to fit its width (down to half size) and showing its top, or
 * the node to keep in view.
 *
 * @param {any} flow - The flow.
 * @param {HTMLElement | null} el - The canvas's box.
 * @param {(viewport: { x: number, y: number, zoom: number }) => void} setViewport - React
 *   Flow's.
 * @param {string | null} [focus] - A node to keep in view.
 * @param {number} [inset] - Room to keep clear at the canvas's left, for something over it
 *   (the editor's palette).
 */
export function frame(flow, el, setViewport, focus = null, inset = 0) {
  if (!el || !flow.nodes.length) return;
  const xs = flow.nodes.map((/** @type {any} */ n) => n.x ?? 0);
  const ys = flow.nodes.map((/** @type {any} */ n) => n.y ?? 0);
  const minX = Math.min(...xs);
  const minY = Math.min(...ys);
  const width = Math.max(...xs) + CARD_WIDTH.wide - minX;
  const height = Math.max(...ys) + CARD_HEIGHT - minY;
  const { clientWidth: w, clientHeight: h } = el;
  const margin = 40;
  // keep clear of the inset only when the flow still fits beside it at half size; in a
  // narrower canvas, the whole flow in view matters more than what lies over it
  const clear = width * 0.5 <= w - inset - margin * 2 ? inset : 0;
  // the width must fit; the height may run on below, but not smaller than 0.7 for it, where
  // the cards get hard to read
  const fitWidth = (w - clear - margin * 2) / width;
  const fitHeight = (h - 120) / height;
  const zoom = Math.max(0.5, Math.min(1, fitWidth, Math.max(0.7, fitHeight)));
  // centred in the whole canvas when that keeps it clear of the inset, else in the room beside it
  let left = (w - width * zoom) / 2;
  if (clear && left < clear + margin) left = Math.max(clear + margin, clear + (w - clear - width * zoom) / 2);
  const x = left - minX * zoom;
  let y = (h - height * zoom) / 2 - minY * zoom;
  if (height * zoom > h - 120) {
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
  if (state === 'done') return <CheckCircle2 size={13} className="text-success" />;
  if (state === 'running') return <Loader2 size={13} className="animate-spin text-accent" />;
  if (state === 'waiting') return <CircleDot size={13} className="text-warning" />;
  if (state === 'stuck') return <CircleAlert size={13} className="text-danger" />;
  return <Circle size={13} className="text-subtle" />;
}

/**
 * A node on the canvas.
 *
 * @param {object} props - React Flow's props.
 * @param {string} props.id - The node's id.
 * @param {any} props.data - { node, byId, problems?, state?, visits?, branches? }; branches are
 *   the outcomes to offer as tabs to drag from, in the editor only.
 * @param {boolean} [props.selected] - Whether it's selected.
 * @returns {import('react').ReactNode} The card.
 */
export function FlowNodeCard({ id, data, selected }) {
  const { node, byId, problems, state, visits, branches } = data;
  // React Flow measures a card's connection points once; a tab that appears later (its edge
  // was deleted) can't be dragged from until the card is measured again
  const updateNodeInternals = useUpdateNodeInternals();
  const tabs = branches?.join(',') ?? '';
  useEffect(() => { updateNodeInternals(id); }, [id, tabs, updateNodeInternals]);
  const meta = KIND_META[node.kind] ?? KIND_META.agent;
  const Icon = meta.icon;
  const compact = node.kind === 'start' || node.kind === 'end';
  const ring = {
    running: 'border-accent pulse-ring',
    waiting: 'border-warning/70',
    stuck: 'border-danger/70',
    done: 'border-border-strong',
  }[/** @type {string} */ (state)] ?? '';

  return (
    <div
      className={cx(
        'group relative rounded-md border bg-panel bg-[linear-gradient(180deg,var(--sheen),transparent_60%)] shadow-[var(--shadow-card)] transition-[border-color,box-shadow,opacity]',
        compact ? 'w-[200px]' : 'w-[260px]',
        selected ? 'border-accent shadow-[0_0_0_1px_var(--accent),var(--shadow-card)]' : 'border-[var(--card-border)] hover:border-[var(--card-border-hover)]',
        ring,
        state === 'idle' && 'opacity-45',
      )}
    >
      {/* one point per side, used both ways (the canvas connects loosely); edges pick the side
          that faces where they go, and their arrowheads show the direction */}
      {SIDES.map((side) => <Handle key={side} type="source" id={side} position={side} />)}
      <div className="flex items-center gap-2 border-b border-border px-3 py-1.5">
        <Icon size={11} strokeWidth={2} className={selected ? 'text-accent' : 'text-subtle'} />
        <span className="flex-1 truncate font-mono text-[9.5px] font-medium uppercase tracking-[0.14em] text-subtle">{meta.label}</span>
        {state && <StateIcon state={state} />}
        {!state && problems > 0 && (
          <span className="size-1.5 rounded-full bg-danger" title={`${problems} problem${problems === 1 ? '' : 's'}`} />
        )}
      </div>
      <div className="space-y-2 px-3 pb-3 pt-2.5">
        <div className="truncate text-[13px] font-medium leading-tight tracking-tight">{node.title || node.id}</div>
        {details(node, byId)}
      </div>
      {branches?.length > 0 && (
        <div className="absolute -bottom-2 right-3 flex gap-1">
          {branches.map((/** @type {string} */ outcome) => (
            <Handle
              key={outcome}
              type="source"
              id={`out:${outcome}`}
              position="bottom"
              className={`outcome-handle outcome-${outcome}`}
              title={`Drag to the step to take on ${outcome}`}
            >
              {outcome}
            </Handle>
          ))}
        </div>
      )}
      {visits > 1 && (
        <span className="absolute -right-2 -top-2 rounded-sm border border-border-strong bg-panel px-1 font-mono text-[10px] text-foreground">
          ×{visits}
        </span>
      )}
    </div>
  );
}

/**
 * A point moved along a card's side, to spread out edges that share that side.
 *
 * @param {string} side - The side: top, right, bottom or left.
 * @param {number} x - The point's x.
 * @param {number} y - The point's y.
 * @param {number} shift - How far to move it: along x on top and bottom, along y on the sides.
 * @returns {[number, number]} The moved point.
 */
function along(side, x, y, shift) {
  return side === 'top' || side === 'bottom' ? [x + shift, y] : [x, y + shift];
}

/**
 * Where an edge's label sits: just after the line leaves its node, so it's clear which line
 * it names even where lines run close together.
 *
 * @param {string} side - The side the edge leaves from: top, right, bottom or left.
 * @param {number} x - The source handle's x.
 * @param {number} y - The source handle's y.
 * @returns {string} The label's CSS transform.
 */
function labelAt(side, x, y) {
  if (side === 'top') return `translate(8px, calc(-100% - 6px)) translate(${x}px, ${y}px)`;
  if (side === 'right') return `translate(10px, -115%) translate(${x}px, ${y}px)`;
  if (side === 'left') return `translate(calc(-100% - 10px), -115%) translate(${x}px, ${y}px)`;
  return `translate(-50%, 8px) translate(${x}px, ${y}px)`;
}

/**
 * The path of a line that leaves sideways, climbs (or drops) at x = cx, and enters its target
 * sideways: three straight legs joined by two evenly rounded corners.
 *
 * @param {number} sx - Where it starts.
 * @param {number} sy - Where it starts.
 * @param {number} cx - Where it climbs.
 * @param {number} tx - Where it ends.
 * @param {number} ty - Where it ends.
 * @returns {string} The SVG path.
 */
function climbPath(sx, sy, cx, tx, ty) {
  const r = Math.min(6, Math.abs(cx - sx), Math.abs(tx - cx), Math.abs(ty - sy) / 2);
  const out = Math.sign(cx - sx) || 1;
  const over = Math.sign(tx - cx) || 1;
  const up = Math.sign(ty - sy) || 1;
  return [
    `M ${sx},${sy}`,
    `L ${cx - out * r},${sy}`,
    `Q ${cx},${sy} ${cx},${sy + up * r}`,
    `L ${cx},${ty - up * r}`,
    `Q ${cx},${ty} ${cx + over * r},${ty}`,
    `L ${tx},${ty}`,
  ].join(' ');
}

/**
 * An edge, coloured by its outcome and labelled with it unless it's a plain "next".
 *
 * @param {any} props - React Flow's edge props.
 * @returns {import('react').ReactNode} The edge.
 */
export function OutcomeEdge(props) {
  const {
    id, sourceX, sourceY, targetX, targetY, sourcePosition, targetPosition, data, selected, markerEnd, style,
  } = props;
  const on = data?.on ?? 'next';
  const [sx, sy] = along(sourcePosition, sourceX, sourceY, data?.shiftOut ?? 0);
  let [tx, ty] = along(targetPosition, targetX, targetY, data?.shiftIn ?? 0);
  // a drop to a card a little to one side (a narrow start card above a wide one) goes straight
  const down = sourcePosition === 'bottom' && targetPosition === 'top';
  if (down && Math.abs(tx - sx) <= 40) tx = sx;
  // between cards close together, corners shrink to fit the gap rather than curl back on it
  const gap = down ? ty - sy : Infinity;
  // a line up to another column climbs in a gap beside its source or target (see toRfEdges)
  const climbX = data?.climbX;
  const [path] = climbX !== undefined
    ? [climbPath(sx, sy, climbX, tx, ty)]
    : getSmoothStepPath({
      sourceX: sx, sourceY: sy, targetX: tx, targetY: ty, sourcePosition, targetPosition,
      borderRadius: Math.max(0, Math.min(6, gap / 4)),
      offset: Math.max(0, Math.min(data?.offset ?? 24, gap / 2)),
    });
  // a climbing line is labelled on its long leg into the target, clear of the climb
  const labelTransform = climbX !== undefined
    ? labelAt(tx > climbX ? 'right' : 'left', climbX, ty)
    : labelAt(data?.side ?? 'bottom', sx, sy);
  const label = on === 'next' ? null : `${on}${data?.max ? ` ×${data.max}` : ''}`;
  const dot = OUTCOME_COLOR[on];

  return (
    <>
      <BaseEdge
        id={id}
        path={path}
        markerEnd={markerEnd}
        interactionWidth={16}
        style={{ ...style, ...(RETRY.has(on) ? { '--edge-dash': '4 3' } : {}) }}
      />
      {(label || selected) && (
        <EdgeLabelRenderer>
          <div
            className={cx(
              'nodrag nopan pointer-events-auto absolute flex items-center gap-1 whitespace-nowrap rounded-sm border bg-panel px-1.5 font-mono text-[9.5px] font-medium uppercase leading-[16px] tracking-[0.04em] text-muted',
              selected ? 'border-accent text-foreground' : 'border-border',
            )}
            style={{ transform: labelTransform, opacity: style?.opacity }}
            title={data?.max ? `On ${on}, at most ${data.max} times` : undefined}
          >
            {dot && <span className="size-[5px] rounded-full" style={{ background: dot }} />}
            {label ?? 'next'}
          </div>
        </EdgeLabelRenderer>
      )}
    </>
  );
}

/**
 * The canvas's grid, as on a drawing sheet: fine lines, and every fifth a little stronger.
 * Put it in a box with the canvas-sheet class, which lights it from the top and fades it out
 * at the edges.
 *
 * @returns {import('react').ReactNode} The grid.
 */
export function CanvasGrid() {
  return (
    <>
      <Background id="minor" variant={BackgroundVariant.Lines} gap={20} lineWidth={0.5} color="var(--grid)" />
      <Background id="major" variant={BackgroundVariant.Lines} gap={100} lineWidth={0.5} color="var(--grid-major)" />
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
 * A node's width on the canvas.
 *
 * @param {any} node - The flow node.
 * @returns {number} Its width.
 */
function widthOf(node) {
  return node.kind === 'start' || node.kind === 'end' ? CARD_WIDTH.compact : CARD_WIDTH.wide;
}

/**
 * The x of a node's left or right side.
 *
 * @param {any} node - The flow node.
 * @param {string} side - left or right.
 * @returns {number} The side's x.
 */
function sideX(node, side) {
  return (node.x ?? 0) + (side === 'right' ? widthOf(node) : 0);
}

/**
 * A node's horizontal center on the canvas.
 *
 * @param {any} node - The flow node.
 * @returns {number} Its center's x.
 */
function centerOf(node) {
  return (node.x ?? 0) + widthOf(node) / 2;
}

/**
 * Which sides an edge leaves and enters by: the most natural route from where its nodes are.
 * - down the same column: bottom to top
 * - across, at about the same height: the facing sides
 * - down to another column: out the side facing it, into the top
 * - up to another column: out the side facing it, up the gap beside the source (or beside the
 *   target, when a card is in the way), into the side facing back
 * - back up the same column (a loop): out and in on the right, around the cards between
 *
 * @param {any} from - The source node.
 * @param {any} to - The target node.
 * @returns {{ out: string, into: string }} The sides.
 */
function sidesOf(from, to) {
  const dx = centerOf(to) - centerOf(from);
  const dy = (to.y ?? 0) - (from.y ?? 0);
  const apart = Math.abs(dx) > CARD_WIDTH.wide * 0.75;

  if (!apart) return dy > 60 ? { out: 'bottom', into: 'top' } : { out: 'right', into: 'right' };
  const toward = dx > 0 ? 'right' : 'left';
  const facing = dx > 0 ? 'left' : 'right';
  if (dy > 60) return { out: toward, into: 'top' };
  return { out: toward, into: facing };
}

/**
 * Groups items by a key, keeping their order.
 *
 * @template T
 * @param {T[]} items - The items.
 * @param {(item: T) => string} keyOf - Each item's key.
 * @returns {Map<string, T[]>} The groups.
 */
function groupBy(items, keyOf) {
  /** @type {Map<string, T[]>} */
  const groups = new Map();
  for (const item of items) groups.set(keyOf(item), [...(groups.get(keyOf(item)) ?? []), item]);
  return groups;
}

/**
 * React Flow's edges for a flow, each routed by where its nodes are (see sidesOf). Edges that
 * share a side of a node are spread along it, and loops each get their own lane, so no two
 * lines run on top of each other.
 *
 * @param {any} flow - The flow.
 * @param {(edge: any) => object} [extra] - More props for each edge.
 * @returns {any[]} The edges.
 */
export function toRfEdges(flow, extra = () => ({})) {
  const byId = new Map(flow.nodes.map((/** @type {any} */ node) => [node.id, node]));
  /** @type {{ edge: any, out: string, into: string, span: number, shiftOut: number, shiftIn: number, lane: number, climbX?: number }[]} */
  const routed = flow.edges.map((/** @type {any} */ edge) => {
    const from = byId.get(edge.from);
    const to = byId.get(edge.to);
    const sides = from && to ? sidesOf(from, to) : { out: 'bottom', into: 'top' };
    const span = Math.abs((to?.y ?? 0) - (from?.y ?? 0));
    return { edge, ...sides, span, shiftOut: 0, shiftIn: 0, lane: 0 };
  });

  // edges that share a side of a node spread out along it, 12px apart
  const ends = routed.flatMap((route) => [
    { route, key: `${route.edge.from}:${route.out}`, end: 'shiftOut' },
    { route, key: `${route.edge.to}:${route.into}`, end: 'shiftIn' },
  ]);
  for (const group of groupBy(ends, (end) => end.key).values()) {
    group.forEach(({ route, end }, at) => {
      route[/** @type {'shiftOut' | 'shiftIn'} */ (end)] = (at - (group.length - 1) / 2) * 12;
    });
  }

  // loops on the same outer side each get their own lane, the shortest innermost
  const loops = routed.filter((route) => route.out === route.into);
  for (const group of groupBy(loops, (route) => route.out).values()) {
    [...group].sort((a, b) => a.span - b.span).forEach((route, at) => { route.lane = at; });
  }

  // lines up to another column climb in the gap beside their source, or beside their target
  // when a card stands in the source's gap; those into the same side of a card each get their
  // own lane, the shortest nearest
  const climbs = routed.filter((route) => route.span > 60 && route.out !== route.into
    && ['left', 'right'].includes(route.out) && ['left', 'right'].includes(route.into));
  for (const group of groupBy(climbs, (route) => `${route.edge.to}:${route.into}`).values()) {
    [...group].sort((a, b) => a.span - b.span).forEach((route, at) => {
      const from = byId.get(route.edge.from);
      const to = byId.get(route.edge.to);
      const lane = 24 + at * 14;
      const besideSource = sideX(from, route.out) + (route.out === 'right' ? lane : -lane);
      const besideTarget = sideX(to, route.into) + (route.into === 'right' ? lane : -lane);
      const [top, bottom] = [Math.min(from.y ?? 0, to.y ?? 0), Math.max(from.y ?? 0, to.y ?? 0) + CARD_HEIGHT];
      /**
       * Whether a card other than the two stands across an upright line at x.
       *
       * @param {number} x - The line's x.
       * @returns {boolean} True when one does.
       */
      const blocked = (x) => flow.nodes.some((/** @type {any} */ n) => n !== from && n !== to
        && x > (n.x ?? 0) && x < (n.x ?? 0) + widthOf(n) && (n.y ?? 0) < bottom && (n.y ?? 0) + CARD_HEIGHT > top);
      route.climbX = blocked(besideSource) && !blocked(besideTarget) ? besideTarget : besideSource;
    });
  }

  return routed.map(({ edge, out, into, shiftOut, shiftIn, lane, climbX }) => ({
    id: edge.id,
    source: edge.from,
    target: edge.to,
    sourceHandle: out,
    targetHandle: into,
    type: 'outcome',
    data: { on: edge.on, max: edge.max, side: out, shiftOut, shiftIn, offset: 24 + lane * 18, climbX },
    markerEnd: { type: 'arrowclosed', width: 12, height: 12, color: 'var(--edge)' },
    ...extra(edge),
  }));
}
