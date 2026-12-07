/**
 * The Workflows tab: the repo's workflows on the left, the selected one on a canvas, and the
 * inspector on the right. Drag node kinds from the palette onto the canvas, drag from a
 * node's side (or its pass, fail, approved or changes tab) to another node to connect them (a
 * drop near a card snaps to it), and right-click the canvas, a node or a transition for what
 * you can do there.
 */
import {
  ConnectionMode, Controls, ReactFlow, ReactFlowProvider, getBezierPath,
  useEdgesState, useNodes, useNodesState, useReactFlow,
} from '@xyflow/react';
import {
  AlertTriangle, Check, CheckCircle2, Copy, CornerDownRight, FileCode2, Maximize, Plus, Save, Trash2,
} from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  CanvasGrid, EDGE_TYPES, KIND_META, NODE_TYPES, frame, toRfEdges, toRfNodes,
} from '../components/canvas.jsx';
import { ContextMenu } from '../components/context-menu.jsx';
import { EdgeInspector, FlowSettings, NodeInspector } from '../components/inspector.jsx';
import { Button, CopyCommand, Empty, Input, Textarea } from '../components/ui.jsx';
import {
  addAfter, copyOf, freeBranches, freeId, freeSpot, insertOnEdge, nearestBox, nearestSide, newNode, nextOutcome, nodeAfter,
  outcomesFor, problemsOf, starterFlow,
} from '../flow.js';
import { api, cx, messageOf } from '../lib.js';

const PALETTE = ['agent', 'parallel', 'command', 'gate', 'end'];
/** The room the floating palette takes at the canvas's left (its width and inset), kept clear when framing. */
const PALETTE_ROOM = 180;
const DRAG_TYPE = 'application/x-shipwise-node';
/** How far outside a card a dropped connection still snaps to it, in flow units: none, so only
 * a drop on the card itself counts. */
const SNAP_REACH = 0;

/**
 * The cards a connection from a node can snap to, as boxes: every other card but the start.
 *
 * @param {any[]} nodes - React Flow's nodes, as measured.
 * @param {string} from - The node the connection comes from.
 * @returns {{ id: string, x: number, y: number, width: number, height: number }[]} Their boxes.
 */
function snapBoxes(nodes, from) {
  return nodes
    .filter((node) => node.id !== from && node.data?.node?.kind !== 'start')
    .map((node) => ({
      id: node.id,
      x: node.position.x,
      y: node.position.y,
      width: node.measured?.width ?? 260,
      height: node.measured?.height ?? 90,
    }));
}

/**
 * The line drawn while a connection is dragged. Over a card (but not on one of its
 * connection points), it snaps to that card's point nearest the card it comes from, and rings
 * the card, showing where a drop will connect.
 *
 * @param {import('@xyflow/react').ConnectionLineComponentProps} props - React Flow's props;
 *   the points are in flow coordinates.
 * @returns {import('react').ReactNode} The line.
 */
function SnapLine({ fromNode, fromX, fromY, fromPosition, toX, toY, toPosition, toHandle }) {
  const nodes = useNodes();
  const boxes = toHandle ? [] : snapBoxes(nodes, fromNode.id);
  const target = boxes.find((box) => box.id === nearestBox(boxes, { x: toX, y: toY }, SNAP_REACH));
  const end = target ? nearestSide(target, { x: fromX, y: fromY }) : { x: toX, y: toY, side: toPosition };
  const [path] = getBezierPath({
    sourceX: fromX, sourceY: fromY, sourcePosition: fromPosition, targetX: end.x, targetY: end.y, targetPosition: /** @type {any} */ (end.side),
  });

  return (
    <g>
      {target && (
        <rect
          x={target.x - 5}
          y={target.y - 5}
          width={target.width + 10}
          height={target.height + 10}
          rx={16}
          fill="none"
          stroke="var(--accent)"
          strokeWidth={2}
        />
      )}
      <path d={path} fill="none" stroke="var(--accent)" strokeWidth={1.75} />
      {target && <circle cx={end.x} cy={end.y} r={4} fill="var(--accent)" />}
    </g>
  );
}

/**
 * The Workflows tab.
 *
 * @param {object} props - Its props.
 * @param {string | undefined} props.name - The workflow in the URL.
 * @param {any} props.catalog - The server's catalog.
 * @param {any[]} props.skills - The skills agents can follow.
 * @param {(path: string) => void} props.navigate - Changes the URL.
 * @param {boolean} props.dark - Whether the dark theme is on.
 * @returns {import('react').ReactNode} The tab.
 */
export function Workflows({ name, catalog, skills, navigate, dark }) {
  const [list, setList] = useState(/** @type {{ flows: any[], scripts: any[] } | null} */ (null));
  const [creating, setCreating] = useState(false);

  const reload = useCallback(() => api('flows').then(setList).catch(() => setList({ flows: [], scripts: [] })), []);
  useEffect(() => { reload(); }, [reload]);

  // with nothing chosen, open the first workflow
  useEffect(() => {
    if (!name && list?.flows.length) navigate(`/workflows/${list.flows[0].name}`);
  }, [name, list, navigate]);

  const script = name?.endsWith('.js') ? name : null;

  return (
    <div className="flex h-full min-h-0">
      <aside className="flex w-64 shrink-0 flex-col border-r border-border bg-surface">
        <div className="flex h-12 items-center justify-between pl-4 pr-2">
          <span className="font-mono text-[10px] font-medium uppercase tracking-[0.12em] text-subtle">Workflows</span>
          <Button size="icon" variant="ghost" title="New workflow" onClick={() => setCreating(true)}><Plus size={16} /></Button>
        </div>
        <div className="flex-1 space-y-0.5 overflow-y-auto px-2 pb-4">
          {creating && (
            <NewWorkflow
              taken={list?.flows.map((flow) => flow.name) ?? []}
              onCancel={() => setCreating(false)}
              onCreate={async (flowName) => {
                await api(`flows/${flowName}`, { flow: starterFlow(flowName) });
                setCreating(false);
                await reload();
                navigate(`/workflows/${flowName}`);
              }}
            />
          )}
          {list?.flows.map((flow, index) => (
            <a
              key={flow.name}
              href={`#/workflows/${flow.name}`}
              className={cx(
                'group flex items-start gap-3 rounded-sm px-2.5 py-2 transition-colors',
                flow.name === name ? 'bg-hover text-foreground shadow-[inset_2px_0_0_var(--accent)]' : 'hover:bg-hover',
              )}
            >
              <span className={cx('pt-px font-mono text-[10px] tabular-nums', flow.name === name ? 'text-accent' : 'text-subtle')}>
                {String(index + 1).padStart(2, '0')}
              </span>
              <div className="min-w-0 flex-1">
                <div className="truncate text-[12.5px] font-medium leading-tight">{flow.name}</div>
                <div className="mt-0.5 truncate text-[11.5px] text-subtle">{flow.description}</div>
              </div>
              {flow.errors > 0 && <span className="mt-1.5 size-1.5 shrink-0 rounded-full bg-danger" title="Has problems" />}
            </a>
          ))}
          {list && !list.flows.length && !creating && (
            <p className="px-2.5 py-2 text-[12.5px] text-muted">No workflows yet. Create one, or run <code className="font-mono">shipwise init</code>.</p>
          )}
          {Boolean(list?.scripts.length) && (
            <>
              <div className="px-2.5 pb-1 pt-5 font-mono text-[10px] font-medium uppercase tracking-[0.12em] text-subtle">Scripts</div>
              {list?.scripts.map((each) => (
                <a
                  key={each.file}
                  href={`#/workflows/${each.file}`}
                  className={cx('flex items-center gap-2.5 rounded-sm px-2.5 py-2', each.file === name ? 'bg-hover text-foreground shadow-[inset_2px_0_0_var(--accent)]' : 'hover:bg-hover')}
                >
                  <FileCode2 size={15} className="text-subtle" />
                  <span className="truncate font-mono text-[12px]">{each.file}</span>
                </a>
              ))}
            </>
          )}
        </div>
      </aside>
      <main className="relative min-w-0 flex-1">
        {script && <ScriptEditor key={script} file={script} />}
        {!script && name && (
          <ReactFlowProvider key={name}>
            <FlowEditor name={name} catalog={catalog} skills={skills} dark={dark} onSaved={reload} onDeleted={async () => { await reload(); navigate('/workflows'); }} />
          </ReactFlowProvider>
        )}
        {!name && list && !list.flows.length && (
          <Empty figure="FIG 0.1" title="Draw your first workflow">
            A workflow is a graph of agents, commands and your reviews. Create one on the left, then run it in Claude Code with
            <code className="mx-1 font-mono text-foreground">run &lt;name&gt; on &lt;task&gt;</code>.
          </Empty>
        )}
      </main>
    </div>
  );
}

/**
 * The inline form for a new workflow's name.
 *
 * @param {object} props - Its props.
 * @param {string[]} props.taken - Names in use.
 * @param {(name: string) => Promise<void>} props.onCreate - Creates it.
 * @param {() => void} props.onCancel - Closes the form.
 * @returns {import('react').ReactNode} The form.
 */
function NewWorkflow({ taken, onCreate, onCancel }) {
  const [value, setValue] = useState('');
  const [error, setError] = useState('');
  const slug = value.trim().toLowerCase().replace(/[^a-z0-9_-]+/g, '-').replace(/^-+|-+$/g, '');

  /**
   * Creates the workflow, if the name is free.
   */
  const submit = async () => {
    if (!slug) return;
    if (taken.includes(slug)) {
      setError(`${slug} already exists`);
      return;
    }
    try {
      await onCreate(slug);
    } catch (err) {
      setError(messageOf(err));
    }
  };

  return (
    <div className="mb-2 space-y-2 rounded-lg border border-border bg-panel p-2.5 shadow-[var(--shadow)]">
      <Input
        autoFocus
        value={value}
        placeholder="workflow name"
        onChange={(e) => { setValue(e.target.value); setError(''); }}
        onKeyDown={(e) => { if (e.key === 'Enter') submit(); if (e.key === 'Escape') onCancel(); }}
      />
      {error && <div className="text-[12px] text-danger">{error}</div>}
      <div className="flex justify-end gap-1.5">
        <Button size="sm" variant="ghost" onClick={onCancel}>Cancel</Button>
        <Button size="sm" variant="primary" disabled={!slug} onClick={submit}>Create</Button>
      </div>
    </div>
  );
}

/**
 * One workflow, on the canvas, with its inspector.
 *
 * @param {object} props - Its props.
 * @param {string} props.name - The workflow.
 * @param {any} props.catalog - The server's catalog.
 * @param {any[]} props.skills - The skills on offer.
 * @param {boolean} props.dark - Whether the dark theme is on.
 * @param {() => void} props.onSaved - Called after a save.
 * @param {() => void} props.onDeleted - Called after it's deleted.
 * @returns {import('react').ReactNode} The editor.
 */
function FlowEditor({ name, catalog, skills, dark, onSaved, onDeleted }) {
  const [draft, setDraft] = useState(/** @type {any} */ (null));
  const [saved, setSaved] = useState('');
  const [check, setCheck] = useState({ errors: /** @type {string[]} */ ([]), warnings: /** @type {string[]} */ ([]) });
  const [selection, setSelection] = useState(/** @type {{ type: 'node' | 'edge', id: string } | null} */ (null));
  const [error, setError] = useState('');
  const [showProblems, setShowProblems] = useState(false);
  const [menu, setMenu] = useState(/** @type {{ at: { x: number, y: number }, items: import('../components/context-menu.jsx').MenuItem[] } | null} */ (null));
  const closeMenu = useCallback(() => setMenu(null), []);
  const [nodes, setNodes, onNodesChange] = useNodesState(/** @type {any[]} */ ([]));
  const [edges, setEdges, onEdgesChange] = useEdgesState(/** @type {any[]} */ ([]));
  const { screenToFlowPosition, setViewport } = useReactFlow();
  const wrapper = useRef(/** @type {HTMLDivElement | null} */ (null));
  // while a line's arrow end is being dragged to another card
  const moving = useRef(false);

  useEffect(() => {
    api(`flows/${name}`)
      .then(({ flow, check: found }) => {
        setDraft(flow);
        setSaved(JSON.stringify(flow));
        setCheck(found);
      })
      .catch((err) => setError(messageOf(err)));
  }, [name, setViewport]);

  // check the draft shortly after each change
  useEffect(() => {
    if (!draft) return undefined;
    const timer = setTimeout(() => {
      api('check', { flow: draft }).then((res) => setCheck(res.check)).catch(() => {});
    }, 250);
    return () => clearTimeout(timer);
  }, [draft]);

  // keep React Flow's nodes and edges in step with the draft, keeping what it measured
  useEffect(() => {
    if (!draft) return;
    const all = [...check.errors, ...check.warnings];
    setNodes((prev) => {
      const old = new Map(prev.map((node) => [node.id, node]));
      return toRfNodes(draft, (node) => ({
        problems: problemsOf(node, check.errors).length,
        branches: freeBranches(draft, node),
      })).map((node) => {
        const before = old.get(node.id);
        return {
          ...before,
          ...node,
          position: before?.dragging ? before.position : node.position,
          selected: selection?.type === 'node' && selection.id === node.id,
          deletable: node.data.node.kind !== 'start',
        };
      });
    });
    setEdges(() => toRfEdges(draft).map((edge) => ({
      ...edge,
      // a line's arrow end can be dragged to another card; where it starts is its outcome
      reconnectable: 'target',
      selected: selection?.type === 'edge' && selection.id === edge.id,
    })));
    void all;
  }, [draft, check, selection, setNodes, setEdges]);

  const dirty = draft !== null && JSON.stringify(draft) !== saved;

  /**
   * Changes the draft: fn gets a copy to change in place.
   *
   * @param {(flow: any) => void} fn - The change.
   */
  const update = useCallback((/** @type {(flow: any) => void} */ fn) => {
    setDraft((/** @type {any} */ current) => {
      if (!current) return current;
      const next = structuredClone(current);
      fn(next);
      return next;
    });
  }, []);

  /**
   * Saves the draft.
   */
  const save = useCallback(async () => {
    if (!draft) return;
    try {
      const res = await api(`flows/${name}`, { flow: draft });
      setSaved(JSON.stringify(draft));
      setCheck(res.check);
      setError('');
      onSaved();
    } catch (err) {
      setError(messageOf(err));
    }
  }, [draft, name, onSaved]);

  // ⌘S / Ctrl+S saves
  useEffect(() => {
    /**
     * Saves on the shortcut.
     *
     * @param {KeyboardEvent} event - The key press.
     */
    const onKey = (event) => {
      if ((event.metaKey || event.ctrlKey) && event.key === 's') {
        event.preventDefault();
        save();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [save]);

  // warn before leaving with unsaved changes
  useEffect(() => {
    if (!dirty) return undefined;
    /**
     * Asks the browser to confirm leaving.
     *
     * @param {BeforeUnloadEvent} event - The event.
     */
    const onLeave = (event) => { event.preventDefault(); };
    window.addEventListener('beforeunload', onLeave);
    return () => window.removeEventListener('beforeunload', onLeave);
  }, [dirty]);

  /**
   * Adds a node of a kind at a point on the screen.
   *
   * @param {string} kind - The kind.
   * @param {{ x: number, y: number }} point - Screen coordinates.
   * @param {boolean} [free] - Move it right until it covers no other node.
   */
  const addNode = (kind, point, free = false) => {
    const at = screenToFlowPosition(point);
    const width = kind === 'end' ? 200 : 260;
    const centered = { x: at.x - width / 2, y: at.y - 30 };
    const node = newNode(draft, kind, free ? freeSpot(draft, centered) : centered);
    update((flow) => { flow.nodes.push(node); });
    setSelection({ type: 'node', id: node.id });
  };

  /**
   * Adds a node in the middle of the canvas, for clicks on the palette.
   *
   * @param {string} kind - The kind.
   */
  const addAtCenter = (kind) => {
    const box = wrapper.current?.getBoundingClientRect();
    if (box) addNode(kind, { x: box.left + box.width / 2, y: box.top + box.height / 2 }, true);
  };

  /**
   * Connects two nodes: a drag from a card's pass, fail, approved or changes tab makes that
   * edge, and a drag from its side makes the first outcome it has free.
   *
   * @param {string} source - The node dragged from.
   * @param {string | null | undefined} sourceHandle - The point dragged from: a side, or
   *   out:<outcome> for a tab.
   * @param {string | null | undefined} target - The node dropped on.
   */
  const connect = (source, sourceHandle, target) => {
    const from = draft.nodes.find((/** @type {any} */ n) => n.id === source);
    const tab = sourceHandle?.startsWith('out:') ? sourceHandle.slice(4) : null;
    const on = tab ? (freeBranches(draft, from).includes(tab) ? tab : null) : nextOutcome(draft, from);
    if (!target || source === target) return;
    if (!on) {
      setError(`"${from?.title ?? source}" has no outcome left to connect. Select one of its transitions to change or delete it.`);
      return;
    }
    setError('');
    const id = freeId(draft.edges.map((/** @type {any} */ e) => e.id), 'e');
    update((flow) => { flow.edges.push({ id, from: source, to: target, on }); });
    setSelection({ type: 'edge', id });
  };

  /**
   * The card a connection dropped off any connection point snaps to: the one under the pointer.
   *
   * @param {MouseEvent | TouchEvent} event - The drop.
   * @param {string} from - The node the connection comes from.
   * @returns {string | null} The card's id, or null.
   */
  const snapTarget = (event, from) => {
    const { clientX, clientY } = 'changedTouches' in event ? event.changedTouches[0] : event;
    return nearestBox(snapBoxes(nodes, from), screenToFlowPosition({ x: clientX, y: clientY }), SNAP_REACH);
  };

  /**
   * Points an edge at another node, when its arrow end is dragged there.
   *
   * @param {string} edgeId - The edge.
   * @param {string | null | undefined} target - The new target.
   */
  const retarget = (edgeId, target) => {
    const edge = draft.edges.find((/** @type {any} */ e) => e.id === edgeId);
    if (!edge || !target || target === edge.from || target === edge.to) return;
    update((flow) => { flow.edges.find((/** @type {any} */ e) => e.id === edgeId).to = target; });
    setSelection({ type: 'edge', id: edgeId });
  };

  /**
   * Deletes a node and its edges.
   *
   * @param {string} id - The node.
   */
  const removeNode = (id) => {
    update((flow) => {
      flow.nodes = flow.nodes.filter((/** @type {any} */ n) => n.id !== id);
      flow.edges = flow.edges.filter((/** @type {any} */ e) => e.from !== id && e.to !== id);
    });
    setSelection(null);
  };

  /**
   * Deletes an edge.
   *
   * @param {string} id - The edge.
   */
  const removeEdge = (id) => {
    update((flow) => { flow.edges = flow.edges.filter((/** @type {any} */ e) => e.id !== id); });
    setSelection(null);
  };

  /**
   * Adds a node and selects it.
   *
   * @param {any} node - The node, from newNode.
   * @param {(flow: any) => void} place - Puts it in the flow, with any edges it needs.
   */
  const addWith = (node, place) => {
    update(place);
    setSelection({ type: 'node', id: node.id });
  };

  /**
   * The menu for a right-click on the empty canvas: add a node there, or frame the workflow.
   *
   * @param {{ x: number, y: number }} point - Where, on the screen.
   * @returns {import('../components/context-menu.jsx').MenuItem[]} Its items.
   */
  const paneMenu = (point) => [
    { heading: 'Add here' },
    ...PALETTE.map((kind) => ({ label: KIND_META[kind].label, icon: KIND_META[kind].icon, onSelect: () => addNode(kind, point) })),
    'divider',
    { label: 'Fit the workflow in view', icon: Maximize, onSelect: () => frame(draft, wrapper.current, setViewport, null, PALETTE_ROOM) },
  ];

  /**
   * The menu for a right-click on a node: add a step after it, continue its agent, duplicate or
   * delete it.
   *
   * @param {any} node - The node.
   * @returns {import('../components/context-menu.jsx').MenuItem[]} Its items.
   */
  const nodeMenu = (node) => {
    const on = nextOutcome(draft, node);
    /** @type {import('../components/context-menu.jsx').MenuItem[]} */
    const items = [];
    if (node.kind !== 'end') {
      items.push({ heading: on ? `Add after, on ${on}` : 'Add after' });
      for (const kind of PALETTE) {
        items.push({
          label: KIND_META[kind].label,
          icon: KIND_META[kind].icon,
          disabled: !on,
          hint: on ? undefined : 'Every outcome of this node already has an edge.',
          onSelect: () => {
            const added = nodeAfter(draft, node, kind);
            addWith(added, (flow) => addAfter(flow, node.id, added));
          },
        });
      }
    }
    if (node.kind === 'agent') {
      items.push('divider', {
        label: 'Continue this agent in a new step',
        icon: CornerDownRight,
        disabled: !on,
        hint: 'A new agent step that picks up where this one left off, with everything it read and did.',
        onSelect: () => {
          const added = { ...nodeAfter(draft, node, 'agent'), title: `Continue ${node.title || node.id}`, context: 'continue', from: node.id };
          addWith(added, (flow) => addAfter(flow, node.id, added));
        },
      });
    }
    if (node.kind !== 'start') {
      items.push(
        'divider',
        {
          label: 'Duplicate',
          icon: Copy,
          onSelect: () => {
            const copy = copyOf(draft, node);
            addWith(copy, (flow) => { flow.nodes.push(copy); });
          },
        },
        { label: 'Delete', icon: Trash2, danger: true, onSelect: () => removeNode(node.id) },
      );
    }
    return items;
  };

  /**
   * The menu for a right-click on an edge: change when it's taken, put a step in its middle, or
   * delete it.
   *
   * @param {any} edge - The edge.
   * @returns {import('../components/context-menu.jsx').MenuItem[]} Its items.
   */
  const edgeMenu = (edge) => {
    const from = draft.nodes.find((/** @type {any} */ n) => n.id === edge.from);
    const outcomes = outcomesFor(from);
    return [
      { heading: 'Taken on' },
      ...(outcomes.includes(edge.on) ? outcomes : [edge.on, ...outcomes]).map((outcome) => ({
        label: outcome,
        icon: outcome === edge.on ? Check : undefined,
        onSelect: () => update((flow) => { flow.edges.find((/** @type {any} */ e) => e.id === edge.id).on = outcome; }),
      })),
      { heading: 'Insert a step here' },
      ...PALETTE.filter((kind) => kind !== 'end').map((kind) => ({
        label: KIND_META[kind].label,
        icon: KIND_META[kind].icon,
        onSelect: () => {
          const source = draft.nodes.find((/** @type {any} */ n) => n.id === edge.from);
          const target = draft.nodes.find((/** @type {any} */ n) => n.id === edge.to);
          const middle = { x: ((source?.x ?? 0) + (target?.x ?? 0)) / 2 + 300, y: ((source?.y ?? 0) + (target?.y ?? 0)) / 2 };
          const added = newNode(draft, kind, freeSpot(draft, middle));
          addWith(added, (flow) => insertOnEdge(flow, edge.id, added));
        },
      })),
      'divider',
      { label: 'Delete transition', icon: Trash2, danger: true, onSelect: () => removeEdge(edge.id) },
    ];
  };

  /**
   * Deletes the workflow, after asking.
   */
  const deleteFlow = async () => {
    if (!window.confirm(`Delete the ${name} workflow? Its file is removed from the repo.`)) return;
    await api(`flows/${name}/delete`, {});
    onDeleted();
  };

  const selectedNode = selection?.type === 'node' ? draft?.nodes.find((/** @type {any} */ n) => n.id === selection.id) : null;
  const selectedEdge = selection?.type === 'edge' ? draft?.edges.find((/** @type {any} */ e) => e.id === selection.id) : null;
  const flowProblems = useMemo(() => {
    if (!draft) return [];
    return check.errors.filter((problem) => !draft.nodes.some((/** @type {any} */ n) => problemsOf(n, [problem]).length));
  }, [draft, check]);

  if (error && !draft) return <Empty icon={<AlertTriangle size={20} />} title="Couldn't open this workflow">{error}</Empty>;
  if (!draft) return null;

  const problemCount = check.errors.length;

  return (
    <div className="flex h-full min-h-0">
      <div className="relative flex min-w-0 flex-1 flex-col">
        <header className="flex h-12 shrink-0 items-center gap-3 border-b border-border bg-background px-5">
          <div className="min-w-24 flex-1">
            <div className="flex items-baseline gap-3">
              <h1 className="truncate text-[14px] font-medium tracking-tight" title={draft.name}>{draft.name}</h1>
              <span className="hidden font-mono text-[10px] uppercase tracking-[0.12em] text-subtle lg:inline">
                {draft.nodes.length} nodes · {draft.edges.length} transitions
              </span>
              {dirty && <span className="font-mono text-[10px] uppercase tracking-[0.12em] text-accent">Edited</span>}
            </div>
          </div>
          <div className="relative">
            <button
              type="button"
              onClick={() => setShowProblems((open) => !open)}
              className={cx(
                'flex h-7 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-md px-2 text-[12px] font-medium cursor-pointer transition-colors hover:bg-hover',
                problemCount ? 'text-danger' : 'text-muted',
              )}
            >
              {problemCount ? <AlertTriangle size={13} /> : <CheckCircle2 size={13} className="text-success" />}
              {problemCount ? `${problemCount} problem${problemCount === 1 ? '' : 's'}` : 'Ready to run'}
              {check.warnings.length > 0 && <span className="text-warning">· {check.warnings.length} warning{check.warnings.length === 1 ? '' : 's'}</span>}
            </button>
            {showProblems && (check.errors.length + check.warnings.length) > 0 && (
              <div className="absolute right-0 top-9 z-20 w-96 space-y-1.5 rounded-md border border-border bg-panel p-3 shadow-[var(--shadow-lg)]">
                {check.errors.map((p) => <div key={p} className="flex gap-2 text-[12.5px] text-danger"><span>●</span>{p}</div>)}
                {check.warnings.map((p) => <div key={p} className="flex gap-2 text-[12.5px] text-warning"><span>●</span>{p}</div>)}
              </div>
            )}
          </div>
          <CopyCommand text={`run ${draft.name} on <task>`} className="hidden w-60 xl:flex" />
          <Button variant="primary" size="sm" onClick={save} disabled={!dirty} title="Save (⌘S)"><Save size={13} /> Save</Button>
        </header>
        {error && <div className="border-b border-danger/25 bg-danger-soft px-5 py-2 text-[12.5px] text-danger">{error}</div>}
        <div
          ref={wrapper}
          className="canvas-sheet relative min-h-0 flex-1"
          onDragOver={(event) => {
            if (event.dataTransfer.types.includes(DRAG_TYPE)) {
              event.preventDefault();
              event.dataTransfer.dropEffect = 'copy';
            }
          }}
          onDrop={(event) => {
            const kind = event.dataTransfer.getData(DRAG_TYPE);
            if (!kind) return;
            event.preventDefault();
            addNode(kind, { x: event.clientX, y: event.clientY });
          }}
        >
          <ReactFlow
            nodes={nodes}
            edges={edges}
            // frame the workflow once the canvas is ready: a viewport set before then is
            // ignored, which left the workflow at the top left
            onInit={() => frame(draft, wrapper.current, setViewport, null, PALETTE_ROOM)}
            nodeTypes={NODE_TYPES}
            edgeTypes={EDGE_TYPES}
            colorMode={dark ? 'dark' : 'light'}
            connectionMode={ConnectionMode.Loose}
            onNodesChange={onNodesChange}
            onEdgesChange={onEdgesChange}
            onNodeDragStop={(_event, _node, dragged) => update((flow) => {
              for (const moved of dragged) {
                const node = flow.nodes.find((/** @type {any} */ n) => n.id === moved.id);
                if (node) {
                  node.x = Math.round(moved.position.x);
                  node.y = Math.round(moved.position.y);
                }
              }
            })}
            onNodeClick={(_event, node) => setSelection({ type: 'node', id: node.id })}
            onEdgeClick={(_event, edge) => setSelection({ type: 'edge', id: edge.id })}
            onPaneClick={() => { setSelection(null); setShowProblems(false); }}
            onPaneContextMenu={(event) => {
              event.preventDefault();
              const at = { x: event.clientX, y: event.clientY };
              setMenu({ at, items: paneMenu(at) });
            }}
            onNodeContextMenu={(event, rfNode) => {
              event.preventDefault();
              const node = draft.nodes.find((/** @type {any} */ n) => n.id === rfNode.id);
              if (!node) return;
              setSelection({ type: 'node', id: node.id });
              setMenu({ at: { x: event.clientX, y: event.clientY }, items: nodeMenu(node) });
            }}
            onEdgeContextMenu={(event, rfEdge) => {
              event.preventDefault();
              const edge = draft.edges.find((/** @type {any} */ e) => e.id === rfEdge.id);
              if (!edge) return;
              setSelection({ type: 'edge', id: edge.id });
              setMenu({ at: { x: event.clientX, y: event.clientY }, items: edgeMenu(edge) });
            }}
            onMoveStart={closeMenu}
            onNodesDelete={(deleted) => update((flow) => {
              const ids = new Set(deleted.map((node) => node.id));
              flow.nodes = flow.nodes.filter((/** @type {any} */ n) => !ids.has(n.id));
              flow.edges = flow.edges.filter((/** @type {any} */ e) => !ids.has(e.from) && !ids.has(e.to));
              setSelection(null);
            })}
            onEdgesDelete={(deleted) => update((flow) => {
              const ids = new Set(deleted.map((edge) => edge.id));
              flow.edges = flow.edges.filter((/** @type {any} */ e) => !ids.has(e.id));
              setSelection(null);
            })}
            onConnect={({ source, sourceHandle, target }) => connect(source, sourceHandle, target)}
            onConnectEnd={(event, state) => {
              // dropped on a card but not on a connection point: connect to that card
              // (the state's own "to" is in pixels from the canvas's corner here, so use the event's)
              // a line's end being moved is handled by onReconnectEnd instead
              if (moving.current || state.isValid || !state.fromNode) return;
              const target = snapTarget(event, state.fromNode.id);
              if (target) connect(state.fromNode.id, state.fromHandle?.id ?? null, target);
            }}
            onReconnectStart={() => { moving.current = true; }}
            onReconnect={(edge, connection) => retarget(edge.id, connection.target)}
            onReconnectEnd={(event, edge, _end, state) => {
              moving.current = false;
              // dropped on a card but not on a connection point: that card, as for a new line
              if (state.isValid || !state.fromNode) return;
              const target = snapTarget(event, state.fromNode.id);
              if (target) retarget(edge.id, target);
            }}
            reconnectRadius={10}
            // a selected line draws above the cards, so its arrow end can be grabbed over the
            // target's connection point (unselected, that spot starts a new line)
            elevateEdgesOnSelect
            connectionRadius={12}
            connectionLineComponent={SnapLine}
            deleteKeyCode={['Backspace', 'Delete']}
            minZoom={0.25}
            maxZoom={1.5}
            proOptions={{ hideAttribution: true }}
          >
            <CanvasGrid />
            <Controls showInteractive={false} position="bottom-left" />
          </ReactFlow>
          <Palette onAdd={addAtCenter} />
          {menu && <ContextMenu at={menu.at} items={menu.items} onClose={closeMenu} />}
        </div>
      </div>
      <aside className="w-[380px] shrink-0 overflow-y-auto overflow-x-hidden border-l border-border bg-panel">
        {selectedNode && (
          <NodeInspector
            key={selectedNode.id}
            flow={draft}
            node={selectedNode}
            skills={skills}
            catalog={catalog}
            problems={problemsOf(selectedNode, check.errors)}
            update={(fn) => update((flow) => fn(flow.nodes.find((/** @type {any} */ n) => n.id === selectedNode.id)))}
            remove={() => removeNode(selectedNode.id)}
          />
        )}
        {selectedEdge && (
          <EdgeInspector
            key={selectedEdge.id}
            flow={draft}
            edge={selectedEdge}
            update={(fn) => update((flow) => fn(flow.edges.find((/** @type {any} */ e) => e.id === selectedEdge.id)))}
            remove={() => removeEdge(selectedEdge.id)}
          />
        )}
        {!selectedNode && !selectedEdge && (
          <FlowSettings flow={draft} update={update} onDelete={deleteFlow} problems={flowProblems} />
        )}
      </aside>
    </div>
  );
}

/**
 * The floating palette of node kinds: drag one onto the canvas, or click to add it in the
 * middle.
 *
 * @param {object} props - Its props.
 * @param {(kind: string) => void} props.onAdd - Adds a node of a kind in the middle.
 * @returns {import('react').ReactNode} The palette.
 */
function Palette({ onAdd }) {
  return (
    <div className="absolute left-4 top-4 z-10 flex flex-col rounded-md border border-border bg-panel/85 p-1 shadow-[var(--shadow-lg)] backdrop-blur">
      <div className="px-2 pb-1 pt-1 font-mono text-[9.5px] font-medium uppercase tracking-[0.14em] text-subtle">Add</div>
      {PALETTE.map((kind) => {
        const meta = KIND_META[kind];
        const Icon = meta.icon;
        return (
          <button
            key={kind}
            type="button"
            draggable
            onDragStart={(event) => {
              event.dataTransfer.setData(DRAG_TYPE, kind);
              event.dataTransfer.effectAllowed = 'copy';
            }}
            onClick={() => onAdd(kind)}
            title={`Drag onto the canvas, or click to add: ${meta.label}`}
            className="group flex cursor-grab items-center gap-2 rounded-sm px-2 py-1.5 text-left text-[12px] text-muted transition-colors hover:bg-hover hover:text-foreground active:cursor-grabbing"
          >
            <Icon size={13} className="text-subtle group-hover:text-accent" />
            {meta.label}
          </button>
        );
      })}
    </div>
  );
}

/**
 * A plain Claude Code workflow script, edited as code.
 *
 * @param {object} props - Its props.
 * @param {string} props.file - The script's file name.
 * @returns {import('react').ReactNode} The editor.
 */
function ScriptEditor({ file }) {
  const [code, setCode] = useState('');
  const [saved, setSaved] = useState('');
  const [check, setCheck] = useState({ errors: /** @type {string[]} */ ([]), warnings: /** @type {string[]} */ ([]) });
  const [error, setError] = useState('');

  useEffect(() => {
    api(`scripts/${file}`).then((script) => {
      setCode(script.code);
      setSaved(script.code);
      setCheck(script.check);
    }).catch((err) => setError(messageOf(err)));
  }, [file]);

  useEffect(() => {
    const timer = setTimeout(() => api('check-script', { code }).then((res) => setCheck(res.check)).catch(() => {}), 300);
    return () => clearTimeout(timer);
  }, [code]);

  return (
    <div className="flex h-full flex-col">
      <header className="flex h-14 shrink-0 items-center gap-3 border-b border-border px-5">
        <FileCode2 size={16} className="text-subtle" />
        <h1 className="flex-1 truncate font-mono text-[13px] font-semibold">.claude/workflows/{file}</h1>
        <CopyCommand text={`run the ${file.replace(/\.js$/, '')} workflow on <task>`} className="hidden w-60 lg:flex" />
        <Button
          variant="primary"
          disabled={code === saved || check.errors.length > 0}
          onClick={async () => {
            try {
              await api(`scripts/${file}`, { code });
              setSaved(code);
              setError('');
            } catch (err) {
              setError(messageOf(err));
            }
          }}
        >
          <Save size={14} /> Save
        </Button>
      </header>
      {(error || check.errors.length > 0 || check.warnings.length > 0) && (
        <div className="space-y-1 border-b border-border bg-surface px-5 py-3 text-[12.5px]">
          {error && <div className="text-danger">{error}</div>}
          {check.errors.map((p) => <div key={p} className="text-danger">{p}</div>)}
          {check.warnings.map((p) => <div key={p} className="text-warning">{p}</div>)}
        </div>
      )}
      <Textarea
        value={code}
        spellCheck={false}
        onChange={(e) => setCode(e.target.value)}
        className="flex-1 resize-none rounded-none border-0 bg-background px-6 py-5 font-mono text-[12.5px] leading-relaxed focus:ring-0"
      />
    </div>
  );
}
