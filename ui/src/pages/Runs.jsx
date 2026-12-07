/**
 * The Runs tab: shipwise runs on the left; the chosen one's workflow on a read-only canvas,
 * lit up by where the run has been, with its steps and outputs beside it. Claude Code's own
 * workflow runs are listed too, under their own heading.
 */
import { Controls, ReactFlow, ReactFlowProvider, useReactFlow } from '@xyflow/react';
import { Activity, ChevronRight, FileCode2 } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { CanvasGrid, EDGE_TYPES, KIND_META, NODE_TYPES, frame, toRfEdges, toRfNodes } from '../components/canvas.jsx';
import { Badge, CopyCommand, Empty, Section } from '../components/ui.jsx';
import { ago, api, between, cx } from '../lib.js';

/** How each run status looks. */
export const STATUS = /** @type {Record<string, { label: string, tone: any }>} */ ({
  running: { label: 'Running', tone: 'accent' },
  waiting: { label: 'Needs you', tone: 'warning' },
  stuck: { label: 'Stuck', tone: 'danger' },
  done: { label: 'Done', tone: 'success' },
  completed: { label: 'Done', tone: 'success' },
  stopped: { label: 'Stopped', tone: 'neutral' },
  failed: { label: 'Failed', tone: 'danger' },
  killed: { label: 'Stopped', tone: 'neutral' },
});

/**
 * The Runs tab.
 *
 * @param {object} props - Its props.
 * @param {string | undefined} props.id - The run in the URL.
 * @param {boolean} props.dark - Whether the dark theme is on.
 * @param {(path: string) => void} props.navigate - Changes the URL.
 * @returns {import('react').ReactNode} The tab.
 */
export function Runs({ id, dark, navigate }) {
  const [data, setData] = useState(/** @type {{ runs: any[], workflowRuns: any[] } | null} */ (null));

  useEffect(() => {
    let live = true;
    /**
     * Loads the lists, and again every few seconds while the tab is open.
     */
    const load = () => { api('runs').then((next) => { if (live) setData(next); }).catch(() => {}); };
    load();
    const timer = setInterval(load, 3000);
    return () => { live = false; clearInterval(timer); };
  }, []);

  useEffect(() => {
    if (!id && data?.runs.length) navigate(`/runs/${data.runs[0].id}`);
  }, [id, data, navigate]);

  const scriptRun = id?.startsWith('cc:') ? data?.workflowRuns.find((run) => `cc:${run.runId}` === id) : null;

  return (
    <div className="flex h-full min-h-0">
      <aside className="flex w-80 shrink-0 flex-col border-r border-border bg-surface">
        <div className="flex h-12 items-center px-4 font-mono text-[10px] font-medium uppercase tracking-[0.12em] text-subtle">Runs</div>
        <div className="flex-1 space-y-0.5 overflow-y-auto px-2 pb-4">
          {data?.runs.map((run) => (
            <a
              key={run.id}
              href={`#/runs/${run.id}`}
              className={cx(
                'block rounded-sm px-3 py-2.5 transition-colors',
                run.id === id ? 'bg-hover text-foreground shadow-[inset_2px_0_0_var(--accent)]' : 'hover:bg-hover',
              )}
            >
              <div className="flex items-center gap-2">
                <span className="min-w-0 flex-1 truncate text-[13px] font-medium">{run.task.split('\n')[0] || run.flow}</span>
                <Badge tone={STATUS[run.status]?.tone} dot>{STATUS[run.status]?.label ?? run.status}</Badge>
              </div>
              <div className="mt-1 flex items-center gap-1.5 text-[11.5px] text-subtle">
                <span className="font-mono">{run.flow}</span>
                <span>·</span>
                <span className="truncate">{run.status === 'done' ? `${run.steps} steps` : run.currentTitle || run.message}</span>
                <span className="ml-auto shrink-0">{ago(run.updated)}</span>
              </div>
            </a>
          ))}
          {data && !data.runs.length && (
            <p className="px-3 py-2 text-[12.5px] leading-relaxed text-muted">
              No runs yet. In Claude Code, ask to <code className="font-mono text-foreground">run build on &lt;task&gt;</code>.
            </p>
          )}
          {Boolean(data?.workflowRuns.length) && (
            <>
              <div className="px-3 pb-1 pt-6 font-mono text-[10px] font-medium uppercase tracking-[0.12em] text-subtle">Claude Code workflow runs</div>
              {data?.workflowRuns.map((run) => (
                <a
                  key={run.runId}
                  href={`#/runs/cc:${run.runId}`}
                  className={cx('block rounded-sm px-3 py-2', `cc:${run.runId}` === id ? 'bg-hover text-foreground shadow-[inset_2px_0_0_var(--accent)]' : 'hover:bg-hover')}
                >
                  <div className="flex items-center gap-2">
                    <FileCode2 size={13} className="shrink-0 text-subtle" />
                    <span className="min-w-0 flex-1 truncate font-mono text-[12px]">{run.name || run.runId}</span>
                    <Badge tone={STATUS[run.status]?.tone ?? 'neutral'}>{STATUS[run.status]?.label ?? run.status}</Badge>
                  </div>
                  <div className="mt-0.5 pl-5 text-[11.5px] text-subtle">{run.agents.length} agents · {ago(run.started)}</div>
                </a>
              ))}
            </>
          )}
        </div>
      </aside>
      <main className="min-w-0 flex-1">
        {id && !scriptRun && !id.startsWith('cc:') && (
          <ReactFlowProvider key={id}><RunView id={id} dark={dark} /></ReactFlowProvider>
        )}
        {scriptRun && <ScriptRunView run={scriptRun} />}
        {data && !data.runs.length && !scriptRun && (
          <Empty figure="FIG 0.2" title="Runs show up here">
            Start one by asking Claude Code to <code className="font-mono text-foreground">run &lt;workflow&gt; on &lt;task&gt;</code>.
            You follow it here, step by step; reviews happen in the chat.
          </Empty>
        )}
      </main>
    </div>
  );
}

/**
 * One shipwise run.
 *
 * @param {object} props - Its props.
 * @param {string} props.id - The run.
 * @param {boolean} props.dark - Whether the dark theme is on.
 * @returns {import('react').ReactNode} The view.
 */
function RunView({ id, dark }) {
  const [run, setRun] = useState(/** @type {any} */ (null));
  const [picked, setPicked] = useState(/** @type {string | null} */ (null));
  const box = useRef(/** @type {HTMLDivElement | null} */ (null));
  const { setViewport } = useReactFlow();
  const framed = useRef(false);

  useEffect(() => {
    let live = true;
    /**
     * Loads the run, and again every few seconds while it's going.
     */
    const load = () => { api(`runs/${id}`).then((res) => { if (live) setRun(res.run); }).catch(() => {}); };
    load();
    const timer = setInterval(load, 2500);
    return () => { live = false; clearInterval(timer); };
  }, [id]);

  // frame the run once, on the node it's at
  useEffect(() => {
    if (!run || framed.current) return;
    framed.current = true;
    requestAnimationFrame(() => frame(run.snapshot, box.current, setViewport, run.current));
  }, [run, setViewport]);

  const { nodes, edges } = useMemo(() => {
    if (!run) return { nodes: [], edges: [] };
    /** @type {Map<string, number>} */
    const visits = new Map();
    for (const step of run.steps) visits.set(step.node, (visits.get(step.node) ?? 0) + 1);
    const lastEdge = lastTaken(run);
    return {
      nodes: toRfNodes(run.snapshot, (node) => ({
        state: stateOf(run, node.id, visits),
        visits: visits.get(node.id) ?? 0,
      })).map((node) => ({ ...node, selected: node.id === picked, draggable: false })),
      edges: toRfEdges(run.snapshot, (edge) => ({
        className: cx(edge.id === lastEdge && ['running', 'waiting'].includes(run.status) && 'edge-live'),
        style: run.taken?.[edge.id] ? undefined : { opacity: 0.45 },
      })),
    };
  }, [run, picked]);

  if (!run) return null;

  const status = STATUS[run.status] ?? { label: run.status, tone: 'neutral' };
  const steps = picked ? run.steps.filter((/** @type {any} */ s) => s.node === picked) : run.steps;

  return (
    <div className="flex h-full min-h-0">
      <div className="flex min-w-0 flex-1 flex-col">
        <header className="flex shrink-0 items-start gap-4 border-b border-border px-6 py-4">
          <div className="min-w-0 flex-1 space-y-1">
            <div className="flex items-center gap-2.5">
              <h1 className="truncate text-[15px] font-semibold">{run.task.split('\n')[0]}</h1>
              <Badge tone={status.tone} dot>{status.label}</Badge>
            </div>
            <div className="flex items-center gap-1.5 text-[12px] text-muted">
              <span className="font-mono">{run.flow}</span>
              <span className="text-subtle">·</span>
              <span>started {ago(run.started)}</span>
              <span className="text-subtle">·</span>
              <span>{between(run.started, ['running', 'waiting'].includes(run.status) ? undefined : run.updated)}</span>
            </div>
            {run.message && <p className="pt-1 text-[12.5px] text-muted">{run.message}</p>}
          </div>
          {run.session && <CopyCommand text={`claude --resume ${run.session}`} className="w-80 shrink-0" />}
        </header>
        <div ref={box} className="canvas-sheet relative min-h-0 flex-1">
          <ReactFlow
            nodes={nodes}
            edges={edges}
            nodeTypes={NODE_TYPES}
            edgeTypes={EDGE_TYPES}
            colorMode={dark ? 'dark' : 'light'}
            nodesConnectable={false}
            nodesDraggable={false}
            className="read-only"
            edgesFocusable={false}
            elementsSelectable
            onNodeClick={(_event, node) => setPicked((now) => (now === node.id ? null : node.id))}
            onPaneClick={() => setPicked(null)}
            minZoom={0.25}
            maxZoom={1.5}
            proOptions={{ hideAttribution: true }}
          >
            <CanvasGrid />
            <Controls showInteractive={false} position="bottom-left" />
          </ReactFlow>
        </div>
      </div>
      <aside className="w-[400px] shrink-0 overflow-y-auto overflow-x-hidden border-l border-border bg-panel">
        <Section
          title={picked ? `Steps at ${run.snapshot.nodes.find((/** @type {any} */ n) => n.id === picked)?.title ?? picked}` : `Steps · ${run.steps.length}`}
          aside={picked ? <button type="button" className="text-[12px] text-accent cursor-pointer" onClick={() => setPicked(null)}>Show all</button> : null}
        >
          {!steps.length && <p className="text-[12.5px] text-muted">Nothing here yet.</p>}
          <ol className="space-y-2">
            {[...steps].reverse().map((/** @type {any} */ step, /** @type {number} */ index, /** @type {any[]} */ all) => (
              <StepCard
                key={`${step.node}-${step.started}-${index}`}
                step={step}
                waiting={step.status === 'running' && run.status === 'waiting'}
                open={index === all.findIndex((each) => each.output)}
              />
            ))}
          </ol>
        </Section>
        <Section title="Task">
          <p className="whitespace-pre-wrap text-[13px] leading-relaxed">{run.task}</p>
          {Object.keys(run.args ?? {}).length > 0 && (
            <div className="flex flex-wrap gap-1.5 pt-1">
              {Object.entries(run.args).map(([key, value]) => (
                <Badge key={key}><span className="font-mono">{key}={String(value)}</span></Badge>
              ))}
            </div>
          )}
        </Section>
        <Section title="Run">
          <div className="space-y-2 text-[12.5px]">
            <Row label="Id"><span className="font-mono">{run.id}</span></Row>
            <Row label="Updated">{ago(run.updated)}</Row>
            {run.session && <Row label="Session"><span className="font-mono">{run.session.slice(0, 8)}</span></Row>}
          </div>
          {['running', 'waiting', 'stuck'].includes(run.status) && (
            <p className="text-[12px] leading-relaxed text-subtle">
              Claude Code drives this run. To pick it up in another session, ask to <code className="font-mono text-muted">continue run {run.id}</code>.
            </p>
          )}
        </Section>
      </aside>
    </div>
  );
}

/**
 * A label and a value, on one line.
 *
 * @param {object} props - Its props.
 * @param {string} props.label - The label.
 * @param {import('react').ReactNode} props.children - The value.
 * @returns {import('react').ReactNode} The row.
 */
function Row({ label, children }) {
  return (
    <div className="flex items-center gap-3">
      <span className="w-20 shrink-0 text-muted">{label}</span>
      <span className="min-w-0 truncate">{children}</span>
    </div>
  );
}

/**
 * One step of a run, which opens to show what it returned.
 *
 * @param {object} props - Its props.
 * @param {any} props.step - The step.
 * @param {boolean} props.open - Whether it starts open.
 * @param {boolean} props.waiting - Whether it's a review waiting for the person.
 * @returns {import('react').ReactNode} The card.
 */
function StepCard({ step, open, waiting }) {
  const meta = KIND_META[step.kind] ?? KIND_META.agent;
  const Icon = meta.icon;
  const summary = step.output?.summary ?? step.output?.feedback ?? '';
  const fields = step.output && typeof step.output === 'object'
    ? Object.entries(step.output).filter(([key]) => key !== 'summary')
    : [];
  const tone = /** @type {Record<string, any>} */ ({ pass: 'success', approved: 'success', fail: 'danger', changes: 'warning' })[step.outcome] ?? 'neutral';

  return (
    <li>
      <details open={open} className="group rounded-xl border border-border bg-background">
        <summary className="flex cursor-pointer list-none items-center gap-3 px-3 py-2.5">
          <span className={cx('grid size-7 shrink-0 place-items-center rounded-lg', meta.tile)}><Icon size={14} /></span>
          <div className="min-w-0 flex-1">
            <div className="truncate text-[13px] font-medium">{step.title}</div>
            <div className="text-[11.5px] text-subtle">
              {waiting ? 'Waiting for you in Claude Code' : step.status === 'running' ? 'In progress' : between(step.started, step.ended)}
              {step.mode === 'continue' && ' · continued agent'}
            </div>
          </div>
          {step.status === 'running'
            ? <Activity size={14} className={waiting ? 'text-warning' : 'text-accent'} />
            : step.outcome && step.outcome !== 'next' && <Badge tone={tone}>{step.outcome}</Badge>}
          <ChevronRight size={14} className="text-subtle transition-transform group-open:rotate-90" />
        </summary>
        {(summary || fields.length > 0) && (
          <div className="space-y-3 border-t border-border px-3 py-3">
            {summary && <p className="whitespace-pre-wrap text-[12.5px] leading-relaxed">{String(summary)}</p>}
            {fields.map(([key, value]) => (
              <div key={key} className="space-y-1">
                <div className="font-mono text-[11px] text-subtle">{key}</div>
                <pre className="max-h-48 overflow-auto whitespace-pre-wrap rounded-lg bg-surface px-2.5 py-2 font-mono text-[11.5px] leading-relaxed">
                  {typeof value === 'string' ? value : JSON.stringify(value, null, 2)}
                </pre>
              </div>
            ))}
          </div>
        )}
      </details>
    </li>
  );
}

/**
 * A node's state in a run, for the canvas.
 *
 * @param {any} run - The run.
 * @param {string} id - The node.
 * @param {Map<string, number>} visits - How often each node ran.
 * @returns {string} running, waiting, stuck, done or idle.
 */
function stateOf(run, id, visits) {
  if (run.current === id) {
    if (run.status === 'waiting') return 'waiting';
    if (run.status === 'stuck') return 'stuck';
    if (run.status === 'running') return 'running';
  }
  const node = run.snapshot.nodes.find((/** @type {any} */ n) => n.id === id);
  if (visits.has(id)) return 'done';
  if (node?.kind === 'start') return 'done';
  if (node?.kind === 'end' && run.status === 'done') return 'done';

  return 'idle';
}

/**
 * The edge the run took last, to animate while it's going.
 *
 * @param {any} run - The run.
 * @returns {string | null} The edge's id.
 */
function lastTaken(run) {
  const done = run.steps.filter((/** @type {any} */ s) => s.status === 'done');
  const last = done[done.length - 1];
  if (!last || !run.current) {
    return run.snapshot.edges.find((/** @type {any} */ e) => e.to === run.current && run.snapshot.nodes.find((/** @type {any} */ n) => n.id === e.from)?.kind === 'start')?.id ?? null;
  }
  const edge = run.snapshot.edges.find((/** @type {any} */ e) => e.from === last.node && e.to === run.current && (e.on === last.outcome || e.on === 'next'));

  return edge?.id ?? null;
}

/**
 * A Claude Code workflow run: its agents by phase, its logs and result.
 *
 * @param {object} props - Its props.
 * @param {any} props.run - The run.
 * @returns {import('react').ReactNode} The view.
 */
function ScriptRunView({ run }) {
  /** @type {Map<string, any[]>} */
  const phases = new Map();
  for (const agent of run.agents) phases.set(agent.phase || 'Agents', [...(phases.get(agent.phase || 'Agents') ?? []), agent]);

  return (
    <div className="h-full overflow-y-auto">
      <div className="mx-auto max-w-3xl space-y-8 px-8 py-10">
        <div className="space-y-2">
          <div className="flex items-center gap-2.5">
            <h1 className="font-mono text-[16px] font-semibold">{run.name || run.runId}</h1>
            <Badge tone={STATUS[run.status]?.tone ?? 'neutral'} dot>{STATUS[run.status]?.label ?? run.status}</Badge>
          </div>
          <div className="text-[12.5px] text-muted">
            Started {ago(run.started)}
            {run.durationMs ? ` · took ${Math.round(run.durationMs / 1000)}s` : ''}
            {run.tokens ? ` · ${Math.round(run.tokens / 1000)}k tokens` : ''}
          </div>
          <CopyCommand text={`claude --resume ${run.session}`} className="max-w-md" />
        </div>
        {[...phases].map(([phase, agents]) => (
          <section key={phase} className="space-y-2">
            <h2 className="font-mono text-[10px] font-medium uppercase tracking-[0.12em] text-subtle">{phase}</h2>
            <div className="divide-y divide-border rounded-xl border border-border bg-panel">
              {agents.map((agent, index) => (
                <details key={index} className="group px-4 py-3">
                  <summary className="flex cursor-pointer list-none items-center gap-3">
                    <span className={cx('size-2 rounded-full', agent.state === 'done' ? 'bg-success' : agent.state === 'running' ? 'bg-accent' : 'bg-subtle')} />
                    <span className="min-w-0 flex-1 truncate text-[13px] font-medium">{agent.label || 'agent'}</span>
                    {agent.durationMs && <span className="text-[11.5px] text-subtle">{Math.round(agent.durationMs / 1000)}s</span>}
                    <ChevronRight size={14} className="text-subtle transition-transform group-open:rotate-90" />
                  </summary>
                  {agent.result && (
                    <pre className="mt-3 max-h-64 overflow-auto whitespace-pre-wrap rounded-lg bg-surface p-3 font-mono text-[11.5px] leading-relaxed">{agent.result}</pre>
                  )}
                </details>
              ))}
            </div>
          </section>
        ))}
        {run.result && (
          <section className="space-y-2">
            <h2 className="font-mono text-[10px] font-medium uppercase tracking-[0.12em] text-subtle">Result</h2>
            <pre className="max-h-96 overflow-auto whitespace-pre-wrap rounded-xl border border-border bg-panel p-4 font-mono text-[12px] leading-relaxed">{run.result}</pre>
          </section>
        )}
      </div>
    </div>
  );
}
