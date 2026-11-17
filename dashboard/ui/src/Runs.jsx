// Active Runs: every task, where it is in its workflow, and the decision it waits on.
import { Background, ConnectionMode, Controls, ReactFlow, ReactFlowProvider, useReactFlow } from '@xyflow/react';
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { post, useResource } from './api.js';
import { fallbackPosition, nodeTypes, toEdges } from './Diagram.jsx';
import { ResizeHandle, useSidebarWidth } from './Resize.jsx';
import { Button, Chip, Doc, ErrorNote, Icon, ago, money } from './ui.jsx';

const runHref = (u, t) => `#/runs/${encodeURIComponent(u)}/${encodeURIComponent(t)}`;

function readPref(key) {
  try {
    return localStorage.getItem(key) === '1';
  } catch {
    return false;
  }
}
function writePref(key, on) {
  try {
    localStorage.setItem(key, on ? '1' : '0');
  } catch {
    /* not remembered */
  }
}

export function Runs({ user, task }) {
  const [all, setAll] = useState(() => readPref('sgb-runs-all'));
  const [finished, setFinished] = useState(() => readPref('sgb-runs-finished'));
  const [listW, setListW] = useSidebarWidth('runList');
  const { data, error } = useResource(`/api/runs${all ? '?all=1' : ''}`);
  const runs = (data?.runs ?? []).filter((r) => finished || !r.done);
  const order = (r) => (r.waiting_on ? 0 : r.running ? 1 : r.done ? 3 : 2);
  runs.sort((a, b) => order(a) - order(b) || b.lastActivity - a.lastActivity);

  // open the first run that needs you when none is picked
  useEffect(() => {
    if (!task && runs.length) location.replace(runHref(runs[0].user, runs[0].task));
  }, [task, runs.length]); // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <div className="runs" style={{ '--runlist-w': `${listW}px` }}>
      <ResizeHandle name="runList" edge="right" width={listW} onChange={setListW} label="runs list" />
      <aside className="run-list">
        <div className="run-list-head">
          <span className="palette-title">Runs</span>
          <label className="check small"><input type="checkbox" checked={all} onChange={(e) => { setAll(e.target.checked); writePref('sgb-runs-all', e.target.checked); }} /> everyone</label>
          <label className="check small"><input type="checkbox" checked={finished} onChange={(e) => { setFinished(e.target.checked); writePref('sgb-runs-finished', e.target.checked); }} /> finished</label>
        </div>
        <ErrorNote error={error} />
        {data && !runs.length && (
          <p className="muted small pad-s">No tasks. Add one at the top of your <code>tasks.md</code> (or <code>sgb new "&lt;title&gt;"</code>) and start it with <code>sgb run &lt;N&gt;</code>.</p>
        )}
        <ul>
          {runs.map((r) => {
            const active = r.user === user && r.task === task;
            return (
              <li key={r.rel}>
                <a href={runHref(r.user, r.task)} className={`run-item ${active ? 'active' : ''}`}>
                  <span className="run-name" title={r.title}>{all && <span className="muted">{r.user}/</span>}Task {r.number}{r.title && <span className="muted">: {r.title}</span>}</span>
                  <span className="run-meta">
                    {r.waiting_on ? <Chip tone={r.waiting_kind === 'stuck' ? 'red' : 'amber'}>waiting</Chip>
                      : r.running ? <Chip tone="blue"><span className="spinner" aria-hidden /> running</Chip>
                      : r.done ? <Chip tone="green">done</Chip> : <Chip>idle</Chip>}
                    <span className="muted small">{r.workflow} · {r.node ?? 'not started'}</span>
                  </span>
                </a>
              </li>
            );
          })}
        </ul>
      </aside>
      {task ? <RunView key={`${user}/${task}`} user={user} task={task} /> : <div className="run-empty muted">Pick a run.</div>}
    </div>
  );
}

function RunView({ user, task }) {
  const base = `/api/runs/${encodeURIComponent(user)}/${encodeURIComponent(task)}`;
  const { data: run, error } = useResource(base);
  const { data: wfData } = useResource(run ? `/api/workflows/${encodeURIComponent(run.workflow)}` : null);
  const panel = useRef(null);
  const [sideW, setSideW] = useSidebarWidth('runSide');
  if (error) return <div className="run-main pad"><ErrorNote error={error} /></div>;
  if (!run) return <div className="run-main loading">Loading…</div>;

  const step = wfData?.workflow.nodes.find((n) => n.id === run.node);
  return (
    <div className="run-main">
      <header className="run-head">
        <div>
          <h1>Task {run.number}{run.title && `: ${run.title}`}</h1>
          <span className="muted">{user} · {run.tasksFile ?? 'not in tasks.md'} · workflow <a href={`#/setup/${encodeURIComponent(run.workflow)}`}>{run.workflow}</a>{run.cost != null && <span title="Billed to your API key or cloud provider"> · {money(run.cost)}</span>} · {ago(run.lastActivity)}</span>
          {run.within?.length > 0 && (
            <div className="within small" title="The Workflow steps this run is inside; the diagram shows the inner workflow">
              <span className="muted">Inside: </span>
              {run.within.map((f, i) => <Frame key={i} frame={f} />)}
            </div>
          )}
        </div>
        {run.running ? <Chip tone="blue"><span className="spinner" aria-hidden /> running ({run.running.by})</Chip>
          : run.done ? <Chip tone="green"><Icon name="check" size={12} /> done</Chip>
          : <CopyCmd cmd={`sgb run ${run.number}`} label={run.lastActivity ? 'Not running. Resume with' : 'Not started. Start with'} />}
      </header>
      <div className="run-grid" style={{ '--runside-w': `${sideW}px` }}>
        <ResizeHandle name="runSide" edge="left" width={sideW} onChange={setSideW} label="run panel" />
        <div className="run-diagram">
          {wfData ? (
            <ReactFlowProvider>
              <RunDiagram wf={wfData.workflow} layout={wfData.layout} run={run} onWaitingClick={() => panel.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' })} />
            </ReactFlowProvider>
          ) : <div className="loading">Loading…</div>}
        </div>
        <div className="run-side">
          <div ref={panel}>{run.waiting ? <Decision run={run} base={base} step={step} /> : <StepNow run={run} step={step} />}</div>
          <RunNotes run={run} />
          {run.section && <div className="card pad-m"><Doc text={run.section} /></div>}
          <RunLog lines={run.log} />
        </div>
      </div>
    </div>
  );
}

function RunDiagram({ wf, layout, run, onWaitingClick }) {
  const flow = useReactFlow();
  const visited = useMemo(() => new Set(run.visited), [run.visited]);
  const skipped = useMemo(() => new Set(run.skipped ?? []), [run.skipped]);
  const pos = useMemo(() => Object.fromEntries(wf.nodes.map((n, i) => [n.id, layout[n.id] ?? fallbackPosition(i)])), [wf, layout]);
  // React Flow drops a node's measured size (and hides it and its edges) whenever it gets a new
  // node object without one, and every live update builds new objects; so keep the sizes it
  // reports and pass them back in
  const [measured, setMeasured] = useState(/** @type {Record<string, { width: number, height: number }>} */ ({}));
  const onNodesChange = (changes) => {
    const dims = changes.filter((c) => c.type === 'dimensions' && c.dimensions);
    if (dims.length) setMeasured((m) => ({ ...m, ...Object.fromEntries(dims.map((c) => [c.id, c.dimensions])) }));
  };
  const nodes = useMemo(() => wf.nodes.map((n) => {
    let status = skipped.has(n.id) ? 'skipped' : visited.has(n.id) ? 'done' : undefined;
    if (n.id === run.node && !run.done) {
      status = run.waiting === 'stuck' ? 'stuck' : run.waiting ? 'waiting' : run.running ? 'running' : 'current';
    }
    if (run.done && n.id === run.node) status = 'done';
    return { id: n.id, type: 'step', position: pos[n.id], measured: measured[n.id], data: { step: n, isStart: wf.start === n.id, status }, draggable: false, connectable: false };
  }), [wf, pos, visited, skipped, run, measured]);
  const edges = useMemo(() => toEdges(wf, pos, { taken: new Set(run.taken), dim: true }), [wf, pos, run.taken]);
  useEffect(() => {
    const n = pos[run.node];
    if (n) setTimeout(() => flow.setCenter(n.x + 100, n.y + 30, { zoom: 0.95, duration: 300 }), 50);
  }, [run.node]); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <ReactFlow nodes={nodes} edges={edges} onNodesChange={onNodesChange} nodeTypes={nodeTypes} nodesDraggable={false} nodesConnectable={false} connectionMode={ConnectionMode.Loose}
      elementsSelectable={false} fitView fitViewOptions={{ padding: 0.15, maxZoom: 1 }} minZoom={0.2} maxZoom={1.6}
      onNodeClick={(_, n) => { if (n.id === run.node && run.waiting) onWaitingClick(); }}
      proOptions={{ hideAttribution: true }}>
      <Background gap={20} size={1.2} />
      <Controls position="bottom-left" showInteractive={false} />
    </ReactFlow>
  );
}

/** One Workflow step the run is inside: its workflow › its title. */
function Frame({ frame }) {
  const { data } = useResource(`/api/workflows/${encodeURIComponent(frame.workflow)}`, { live: false });
  const step = data?.workflow.nodes.find((n) => n.id === frame.step);
  return (
    <span className="frame">
      <a href={`#/setup/${encodeURIComponent(frame.workflow)}`}>{frame.workflow}</a> › {step?.title || frame.step}
    </span>
  );
}

/** The run's inputs, what the agent decided, and what the last step passed on. */
function RunNotes({ run }) {
  const decided = Object.entries(run.flags ?? {}).filter(([, v]) => v).map(([k]) => k);
  const inputs = Object.entries(run.inputs ?? {});
  if (!decided.length && !inputs.length && !run.feedback) return null;
  return (
    <div className="card pad-m notes">
      {inputs.length > 0 && <p className="small chip-list"><span className="muted">Inputs: </span>{inputs.map(([k, v]) => <Chip key={k}><code>{k}={String(v)}</code></Chip>)}</p>}
      {decided.length > 0 && <p className="small chip-list"><span className="muted">Decided: </span>{decided.map((d) => <Chip key={d} tone="amber">{d}</Chip>)}</p>}
      {run.feedback && (
        <>
          <p className="muted small">Feedback from {run.feedback.from}</p>
          <Doc text={run.feedback.text} />
        </>
      )}
    </div>
  );
}

function StepNow({ run, step }) {
  if (run.done) {
    return (
      <div className="card pad-m">
        <h3>Done</h3>
        {run.result ? <p>{run.result}</p> : <p className="muted small">The run reached an End step.</p>}
      </div>
    );
  }
  return (
    <div className="card pad-m">
      <h3>{step?.title ?? run.node}</h3>
      <p className="muted small">{run.running ? 'Running now. The diagram follows along.' : 'Stopped here. Resume it from a terminal to continue.'}</p>
    </div>
  );
}

function Decision({ run, base, step }) {
  const [mode, setMode] = useState(null);
  const [note, setNote] = useState('');
  const [choiceNote, setChoiceNote] = useState('');
  // busy: what's being sent ('approve', 'changes', or a choice's name)
  const [state, setState] = useState({ busy: null, error: null, lines: null });
  const send = async (busy, path, body) => {
    setState({ busy, error: null, lines: null });
    try {
      const r = await post(`${base}/${path}`, body);
      setState({ busy: null, error: null, lines: r.lines });
      setMode(null);
      setNote('');
      setChoiceNote('');
    } catch (error) {
      setState({ busy: null, error, lines: null });
    }
  };
  const act = (kind) => send(kind, kind, kind === 'changes' ? { note } : {});
  const choose = (choice) => send(`choice:${choice}`, 'choose', { choice, ...(choiceNote.trim() ? { note: choiceNote } : {}) });
  const choices = Object.entries(run.choices ?? {});
  const stuck = run.waiting === 'stuck';
  return (
    <div className={`card decision ${stuck ? 'is-stuck' : ''}`}>
      <div className="decision-head">
        <span className="gate-pulse" aria-hidden />
        <h3>{step?.title ?? run.node} {stuck ? 'needs you' : 'is waiting on you'}</h3>
      </div>
      <p className="reason">{run.reason}</p>
      {run.gate && <Doc text={run.gate.text} />}
      {state.lines && <pre className="result-lines">{state.lines.join('\n')}</pre>}
      {choices.length > 0 && !mode && (
        <input className="choice-note" value={choiceNote} onChange={(e) => setChoiceNote(e.target.value)} placeholder="Note with your choice (optional)" aria-label="Note with your choice" />
      )}
      <div className="row">
        <Button tone="primary" icon="check" busy={state.busy === 'approve'} disabled={!!state.busy} onClick={() => act('approve')}>{stuck ? 'Continue as passed' : 'Approve'}</Button>
        {choices.map(([c, label]) => (
          <Button key={c} busy={state.busy === `choice:${c}`} disabled={!!state.busy} onClick={() => choose(c)} title={`Choose "${c}" (sgb choose ${run.number} ${c})`}>{label || c}</Button>
        ))}
        {run.canChange && <Button tone={mode ? 'selected' : 'default'} icon="edit" onClick={() => setMode(mode ? null : 'changes')}>{stuck ? 'Run again with a note' : 'Request changes'}</Button>}
      </div>
      {mode && (
        <form className="note-form" onSubmit={(e) => { e.preventDefault(); act('changes'); }}>
          <label className="small muted" htmlFor="note">The note becomes a checkbox under Task {run.number} in tasks.md for the builder.</label>
          <textarea id="note" rows={3} value={note} onChange={(e) => setNote(e.target.value)} autoFocus />
          <div className="row">
            <Button tone="primary" type="submit" busy={state.busy === 'changes'} disabled={!note.trim() || !!state.busy}>{stuck ? 'Add note and run again' : 'Request changes'}</Button>
            <Button tone="ghost" type="button" onClick={() => setMode(null)}>Cancel</Button>
          </div>
        </form>
      )}
      <ErrorNote error={state.error} />
      {!run.running && <p className="muted small">This run isn't running, so your decision is saved for when it resumes (<code>sgb run {run.number}</code>).</p>}
    </div>
  );
}

function RunLog({ lines }) {
  const ref = useRef(null);
  useLayoutEffect(() => {
    if (ref.current) ref.current.scrollTop = ref.current.scrollHeight;
  }, [lines]);
  return (
    <div className="card run-log">
      <div className="run-log-head">factory.log</div>
      <div className="run-log-body" ref={ref}>
        {lines.length ? lines.map((l, i) => (
          <div key={i} className={`log-line ${/^-> /.test(l.text) ? 'adv' : /^WAITING/.test(l.text) ? 'wait' : /^ERROR/.test(l.text) ? 'err' : ''}`}>
            <time>{l.at.slice(11)}</time><span>{l.text}</span>
          </div>
        )) : <p className="muted small">Nothing yet.</p>}
      </div>
    </div>
  );
}

function CopyCmd({ cmd, label }) {
  const [copied, setCopied] = useState(false);
  return (
    <span className="copy-cmd">
      <span className="muted small">{label}</span>
      <code>{cmd}</code>
      <button className="icon-btn" title="Copy" onClick={() => {
        navigator.clipboard?.writeText(cmd).then(() => { setCopied(true); setTimeout(() => setCopied(false), 1200); }, () => {});
      }}><Icon name={copied ? 'check' : 'copy'} size={14} /></button>
    </span>
  );
}
