// Workflow Setup: a draw.io-style editor for sgb-orchestrator/workflows/<name>.json.
import {
  Background, ConnectionMode, Controls, MiniMap, ReactFlow, ReactFlowProvider, applyNodeChanges, useNodesInitialized, useReactFlow,
} from '@xyflow/react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { get, post, useResource } from './api.js';
import { TYPE_META, edgeId, fallbackPosition, nodeTypes, stepKind, toEdges } from './Diagram.jsx';
import { ResizeHandle, useSidebarWidth } from './Resize.jsx';
import { Button, Chip, ErrorNote, Icon } from './ui.jsx';

// palette entries: a review is a Skill step that's fresh, read-only and gets the changes
const NEW_STEP = {
  skill: { type: 'skill', title: 'New step', session: 'builder', skills: [], prompt: '' },
  review: { type: 'skill', title: 'Review', session: 'fresh', readOnly: true, changes: true, skills: ['review-core'], prompt: '' },
  command: { type: 'command', title: 'Command', run: '{test_command}' },
  gate: { type: 'gate', title: 'Gate', message: '' },
  end: { type: 'end', title: 'Done' },
};

const BLANK = {
  start: 'build',
  nodes: [
    { id: 'build', type: 'skill', title: 'Build', session: 'builder', skills: ['build'], prompt: 'Implement every unchecked item in {task}. Tick each item in that section as you finish it. Don\'t commit.' },
    { id: 'done', type: 'end', title: 'Done' },
  ],
  edges: [{ from: 'build', to: 'done', on: 'pass' }],
};

export function Setup({ name, onPick, catalog }) {
  const list = useResource('/api/workflows');
  const names = list.data?.workflows ?? [];
  return (
    <ReactFlowProvider>
      <Editor key={name} name={name} names={names} onPick={onPick} catalog={catalog} reloadList={list.reload} />
    </ReactFlowProvider>
  );
}

function Editor({ name, names, onPick, catalog, reloadList }) {
  const flow = useReactFlow();
  const [loaded, setLoaded] = useState(null); // { builtin, file }
  const [wf, setWf] = useState(null);
  const [nodes, setNodes] = useState([]);
  const [dirty, setDirty] = useState(false);
  const [sel, setSel] = useState(null); // { kind: 'node' | 'edge', id }
  const [check, setCheck] = useState({ errors: [], warnings: [] });
  const [saveState, setSaveState] = useState({ busy: false, error: null, done: false });
  const [error, setError] = useState(null);
  const [notice, setNotice] = useState(null);
  const wrap = useRef(null);
  const [paletteW, setPaletteW] = useSidebarWidth('palette');
  const [inspectorW, setInspectorW] = useSidebarWidth('inspector');

  // load
  const load = useCallback(async () => {
    try {
      const r = await get(`/api/workflows/${encodeURIComponent(name)}`);
      setLoaded({ builtin: r.builtin, file: r.file });
      setWf(r.workflow);
      setNodes(r.workflow.nodes.map((n, i) => ({ id: n.id, type: 'step', position: r.layout[n.id] ?? fallbackPosition(i), data: { step: n, isStart: r.workflow.start === n.id } })));
      setCheck(r.check);
      setDirty(false);
      setSel(null);
      setError(null);
    } catch (e) {
      setError(e);
    }
  }, [name, flow]);
  useEffect(() => {
    load();
  }, [load]);

  // fit the view once the boxes have been measured
  const ready = useNodesInitialized();
  const fitted = useRef(false);
  useEffect(() => {
    if (ready && !fitted.current) {
      fitted.current = true;
      flow.fitView({ padding: 0.12, maxZoom: 1 });
    }
  }, [ready, flow]);

  // keep node data in step with the workflow
  const problems = useMemo(() => new Set(check.errors.flatMap((m) => wf?.nodes.filter((n) => m.startsWith(`${n.title || n.id}:`) || m.startsWith(`${n.title || n.id} `)).map((n) => n.id) ?? [])), [check, wf]);
  useEffect(() => {
    if (!wf) return;
    setNodes((prev) => wf.nodes.map((n, i) => {
      const p = prev.find((x) => x.id === n.id);
      return { ...(p ?? { id: n.id, type: 'step', position: fallbackPosition(i) }), id: n.id, type: 'step', data: { step: n, isStart: wf.start === n.id, problem: problems.has(n.id) } };
    }));
  }, [wf, problems]);

  // live validation
  useEffect(() => {
    if (!wf || !dirty) return;
    const t = setTimeout(() => post('/api/workflows/check', { workflow: wf }).then(setCheck, () => {}), 250);
    return () => clearTimeout(t);
  }, [wf, dirty]);

  const pos = useMemo(() => Object.fromEntries(nodes.map((n) => [n.id, n.position])), [nodes]);
  const edges = useMemo(() => (wf ? toEdges(wf, pos, { selected: sel?.kind === 'edge' ? sel.id : null }) : []), [wf, pos, sel]);

  const change = (fn) => {
    setWf((w) => fn(structuredClone(w)));
    setDirty(true);
    setSaveState({ busy: false, error: null, done: false });
  };

  // ── canvas events ─────────────────────────────────────────────────────────
  const onNodesChange = (changes) => {
    const removed = changes.filter((c) => c.type === 'remove').map((c) => c.id);
    if (removed.length) {
      change((w) => {
        w.nodes = w.nodes.filter((n) => !removed.includes(n.id));
        w.edges = w.edges.filter((e) => !removed.includes(e.from) && !removed.includes(e.to));
        if (removed.includes(w.start)) w.start = w.nodes[0]?.id ?? '';
        return w;
      });
      setSel(null);
    }
    if (changes.some((c) => c.type === 'position' && c.dragging)) setDirty(true);
    setNodes((nds) => applyNodeChanges(changes.filter((c) => c.type !== 'remove'), nds));
    const picked = changes.find((c) => c.type === 'select' && c.selected);
    if (picked) setSel({ kind: 'node', id: picked.id });
  };

  const onEdgesChange = (changes) => {
    const removed = new Set(changes.filter((c) => c.type === 'remove').map((c) => c.id));
    if (removed.size) {
      change((w) => {
        w.edges = w.edges.filter((e, i) => !removed.has(edgeId(e, i)));
        return w;
      });
      setSel(null);
    }
    const picked = changes.find((c) => c.type === 'select' && c.selected);
    if (picked) setSel({ kind: 'edge', id: picked.id });
  };

  const onConnect = ({ source, target }) => {
    if (!source || !target) return;
    const from = wf.nodes.find((n) => n.id === source);
    const outcomes = catalog?.stepTypes[from?.type]?.outcomes ?? [];
    const used = new Set(wf.edges.filter((e) => e.from === source).map((e) => e.on));
    const on = outcomes.find((o) => !used.has(o));
    if (!on) {
      setNotice(outcomes.length ? `${from.title || source}: every outcome already has an arrow. Select one to change it.` : 'An End step has no arrows out.');
      return;
    }
    let index = wf.edges.length;
    change((w) => {
      w.edges.push({ from: source, to: target, on });
      index = w.edges.length - 1;
      return w;
    });
    setSel({ kind: 'edge', id: edgeId({ from: source, to: target, on }, index) });
    setNotice(null);
  };

  // dropping an arrow anywhere on a box connects to it, not only on its edge dots
  const onConnectEnd = (event, state) => {
    if (state?.isValid || !state?.fromNode) return;
    const pt = 'changedTouches' in event ? event.changedTouches[0] : event;
    const id = document.elementFromPoint(pt.clientX, pt.clientY)?.closest('.react-flow__node')?.getAttribute('data-id');
    if (id && id !== state.fromNode.id) onConnect({ source: state.fromNode.id, target: id });
  };

  const addStep = (kind, position) => {
    const base = kind === 'end' ? 'done' : kind;
    let id = base;
    for (let i = 2; wf.nodes.some((n) => n.id === id); i++) id = `${base}-${i}`;
    const step = { id, ...structuredClone(NEW_STEP[kind]) };
    change((w) => {
      w.nodes.push(step);
      if (!w.start) w.start = id;
      return w;
    });
    setNodes((nds) => [...nds.map((n) => ({ ...n, selected: false })), { id, type: 'step', position, data: { step }, selected: true }]);
    setSel({ kind: 'node', id });
  };

  const onDrop = (e) => {
    e.preventDefault();
    const type = e.dataTransfer.getData('application/x-sgb-step');
    if (!TYPE_META[type]) return;
    addStep(type, flow.screenToFlowPosition({ x: e.clientX - 100, y: e.clientY - 24 }));
  };

  // clicked rather than dragged: put it in free space to the right of the graph, level with the
  // middle of the view, and bring it into view
  const addFromPalette = (type) => {
    const box = wrap.current?.getBoundingClientRect();
    const mid = box ? flow.screenToFlowPosition({ x: box.left + box.width / 2, y: box.top + box.height / 2 }) : { x: 0, y: 0 };
    const right = nodes.length ? Math.max(...nodes.map((n) => n.position.x)) + 280 : 0;
    const position = { x: Math.round(right / 10) * 10, y: Math.round((mid.y - 25) / 10) * 10 };
    addStep(type, position);
    setTimeout(() => flow.setCenter(position.x + 100, position.y + 25, { zoom: flow.getZoom(), duration: 250 }), 30);
  };

  // ── edits from the inspector ──────────────────────────────────────────────
  const updateStep = (id, patch) => change((w) => {
    const n = w.nodes.find((x) => x.id === id);
    Object.assign(n, patch);
    for (const [k, v] of Object.entries(patch)) if (v === undefined || v === '') delete n[k];
    return w;
  });

  const renameStep = (id, next) => {
    if (!/^[a-z0-9][a-z0-9_-]*$/.test(next) || wf.nodes.some((n) => n.id === next)) return false;
    change((w) => {
      w.nodes.find((n) => n.id === id).id = next;
      for (const e of w.edges) {
        if (e.from === id) e.from = next;
        if (e.to === id) e.to = next;
      }
      if (w.start === id) w.start = next;
      return w;
    });
    setNodes((nds) => nds.map((n) => (n.id === id ? { ...n, id: next } : n)));
    setSel({ kind: 'node', id: next });
    return true;
  };

  const updateEdge = (index, patch) => change((w) => {
    Object.assign(w.edges[index], patch);
    if (patch.max === undefined) delete w.edges[index].max;
    return w;
  });

  const removeSelected = () => {
    if (sel?.kind === 'node') onNodesChange([{ type: 'remove', id: sel.id }]);
    if (sel?.kind === 'edge') onEdgesChange([{ type: 'remove', id: sel.id }]);
  };

  // ── save, new, duplicate, delete ──────────────────────────────────────────
  const save = async (as = name) => {
    setSaveState({ busy: true, error: null, done: false });
    try {
      const layout = Object.fromEntries(flow.getNodes().map((n) => [n.id, n.position]));
      const r = await post(`/api/workflows/${encodeURIComponent(as)}`, { workflow: wf, layout });
      setCheck(r.check);
      setDirty(false);
      setSaveState({ busy: false, error: null, done: true });
      if (as !== name) onPick(as);
      else setLoaded((l) => ({ ...l, builtin: false, file: r.file }));
      reloadList();
      return true;
    } catch (e) {
      setSaveState({ busy: false, error: e, done: false });
      return false;
    }
  };

  const askName = (label) => {
    const n = window.prompt(`${label}: a name with lowercase letters, digits and dashes`);
    if (!n) return null;
    if (!/^[a-z0-9][a-z0-9-]*$/.test(n)) {
      setNotice('Workflow names use lowercase letters, digits and dashes.');
      return null;
    }
    if (names.some((x) => x.name === n)) {
      setNotice(`There's already a workflow called "${n}".`);
      return null;
    }
    return n;
  };

  const createNew = async () => {
    if (dirty && !window.confirm('Discard unsaved changes?')) return;
    const n = askName('New workflow');
    if (!n) return;
    try {
      await post(`/api/workflows/${encodeURIComponent(n)}`, { workflow: { ...BLANK, name: n }, layout: { spec: { x: 0, y: 0 }, done: { x: 0, y: 160 } } });
      reloadList();
      onPick(n);
    } catch (e) {
      setSaveState({ busy: false, error: e, done: false });
    }
  };

  const duplicate = async () => {
    const n = askName(`Copy of ${name}`);
    if (n) await save(n);
  };

  const remove = async () => {
    if (!window.confirm(`Delete the workflow "${name}"? Tasks that use it won't be able to run until you pick another.`)) return;
    try {
      await post(`/api/workflows/${encodeURIComponent(name)}/delete`);
      reloadList();
      onPick('default');
    } catch (e) {
      setSaveState({ busy: false, error: e, done: false });
    }
  };

  const pick = (n) => {
    if (n === name) return;
    if (dirty && !window.confirm('Discard unsaved changes?')) return;
    onPick(n);
  };

  // keyboard: ⌘/Ctrl-S saves
  useEffect(() => {
    const on = (e) => {
      if ((e.metaKey || e.ctrlKey) && e.key === 's') {
        e.preventDefault();
        if (dirty && !check.errors.length) save();
      }
    };
    window.addEventListener('keydown', on);
    return () => window.removeEventListener('keydown', on);
  });

  // warn before leaving with unsaved changes
  useEffect(() => {
    if (!dirty) return;
    const on = (e) => e.preventDefault();
    window.addEventListener('beforeunload', on);
    return () => window.removeEventListener('beforeunload', on);
  }, [dirty]);

  if (error) return <div className="pad"><ErrorNote error={error} /></div>;
  if (!wf) return <div className="loading">Loading…</div>;

  const selectedStep = sel?.kind === 'node' ? wf.nodes.find((n) => n.id === sel.id) : null;
  const selectedEdgeIndex = sel?.kind === 'edge' ? wf.edges.findIndex((e, i) => edgeId(e, i) === sel.id) : -1;
  const problems_ = check.errors.length + check.warnings.length;

  return (
    <div className="setup">
      <div className="toolbar">
        <label className="wf-pick">
          <span className="muted small">Workflow</span>
          <select value={name} onChange={(e) => pick(e.target.value)}>
            {names.map((w) => <option key={w.name} value={w.name}>{w.name}{w.builtin ? ' (built in)' : ''}</option>)}
            {!names.some((w) => w.name === name) && <option value={name}>{name}</option>}
          </select>
        </label>
        <Button tone="ghost" icon="plus" onClick={createNew} title="New workflow">New</Button>
        <Button tone="ghost" icon="copy" onClick={duplicate} title="Save a copy under a new name">Duplicate</Button>
        {name !== 'default' && <Button tone="ghost" icon="trash" onClick={remove} title="Delete this workflow">Delete</Button>}
        <span className="toolbar-gap" />
        <span className="file-note muted small" title={loaded?.builtin ? 'Saving creates this file in your repo' : ''}>
          {loaded?.builtin ? `built in · saves to sgb-orchestrator/workflows/${name}.json` : loaded?.file}
        </span>
        {check.errors.length ? <Chip tone="red">{check.errors.length} problem{check.errors.length === 1 ? '' : 's'}</Chip>
          : check.warnings.length ? <Chip tone="amber">{check.warnings.length} warning{check.warnings.length === 1 ? '' : 's'}</Chip>
          : <Chip tone="green"><Icon name="check" size={12} /> valid</Chip>}
        <Button tone="primary" icon="save" busy={saveState.busy} disabled={!dirty || check.errors.length > 0} onClick={() => save()} title="Save (Ctrl/⌘-S)">
          {dirty ? 'Save' : saveState.done ? 'Saved' : 'Saved'}
        </Button>
      </div>
      <ErrorNote error={saveState.error} />

      <div className="setup-body" style={{ '--palette-w': `${paletteW}px`, '--inspector-w': `${inspectorW}px` }}>
        <ResizeHandle name="palette" edge="right" width={paletteW} onChange={setPaletteW} label="steps palette" />
        <ResizeHandle name="inspector" edge="left" width={inspectorW} onChange={setInspectorW} label="properties panel" />
        <aside className="palette" aria-label="Steps">
          <div className="palette-title">Steps</div>
          {Object.entries(TYPE_META).map(([type, m]) => (
            <button key={type} className={`palette-item type-${type}`} draggable
              onDragStart={(e) => { e.dataTransfer.setData('application/x-sgb-step', type); e.dataTransfer.effectAllowed = 'move'; }}
              onClick={() => addFromPalette(type)} title={`${m.hint}. Drag onto the canvas, or click to add.`}>
              <span className="step-icon"><Icon name={m.icon} size={14} /></span>
              <span>
                <span className="palette-label">{m.label}</span>
                <span className="palette-hint">{m.hint}</span>
              </span>
            </button>
          ))}
          <p className="palette-help muted small">Drag from a box's edge to another box to add an arrow. Select a box or arrow and press Delete to remove it.</p>
        </aside>

        <div className="canvas" ref={wrap} onDragOver={(e) => { e.preventDefault(); e.dataTransfer.dropEffect = 'move'; }} onDrop={onDrop}>
          <ReactFlow
            nodes={nodes}
            edges={edges}
            nodeTypes={nodeTypes}
            onNodesChange={onNodesChange}
            onEdgesChange={onEdgesChange}
            onConnect={onConnect}
            onConnectEnd={onConnectEnd}
            connectionMode={ConnectionMode.Loose}
            connectionRadius={30}
            onPaneClick={() => setSel(null)}
            deleteKeyCode={['Backspace', 'Delete']}
            snapToGrid
            snapGrid={[10, 10]}
            minZoom={0.2}
            maxZoom={1.8}
            proOptions={{ hideAttribution: true }}
          >
            <Background gap={20} size={1.2} />
            <Controls position="bottom-left" />
            <MiniMap pannable zoomable className="minimap" />
          </ReactFlow>
          {notice && <div className="toast" role="status">{notice}<button className="link-btn" onClick={() => setNotice(null)}>Dismiss</button></div>}
          {problems_ > 0 && (
            <details className="problems">
              <summary>{check.errors.length ? `${check.errors.length} to fix before saving` : `${check.warnings.length} warning${check.warnings.length === 1 ? '' : 's'}`}</summary>
              <ul>
                {check.errors.map((m) => <li key={m} className="err">{m}</li>)}
                {check.warnings.map((m) => <li key={m} className="warn">{m}</li>)}
              </ul>
            </details>
          )}
        </div>

        <aside className="inspector">
          {selectedStep ? (
            <StepForm key={selectedStep.id} step={selectedStep} isStart={wf.start === selectedStep.id} catalog={catalog} decisions={Object.keys(wf.decisions ?? {})}
              onChange={(p) => updateStep(selectedStep.id, p)} onRename={(id) => renameStep(selectedStep.id, id)}
              onStart={() => change((w) => ({ ...w, start: selectedStep.id }))} onDelete={removeSelected} />
          ) : selectedEdgeIndex >= 0 ? (
            <EdgeForm edge={wf.edges[selectedEdgeIndex]} wf={wf} catalog={catalog} onChange={(p) => updateEdge(selectedEdgeIndex, p)} onDelete={removeSelected} />
          ) : (
            <WorkflowForm wf={wf} onChange={(p) => change((w) => ({ ...w, ...p }))} />
          )}
        </aside>
      </div>
    </div>
  );
}

// ── inspector forms ──────────────────────────────────────────────────────────

function Field({ label, hint, children }) {
  return (
    <label className="field">
      <span className="field-label">{label}</span>
      {children}
      {hint && <span className="field-hint">{hint}</span>}
    </label>
  );
}

const VARS = 'Placeholders: {task} {tasks} {spec} {run} {changes} {feedback} {last_log} {test_command}';

/** A list field edited as one item per line. */
function Lines({ value, onChange, placeholder, rows = 3 }) {
  const [draft, setDraft] = useState((value ?? []).join('\n'));
  return (
    <textarea className="mono" rows={rows} value={draft} placeholder={placeholder}
      onChange={(e) => { setDraft(e.target.value); const v = e.target.value.split('\n').map((x) => x.trim()).filter(Boolean); onChange(v.length ? v : undefined); }} />
  );
}

function StepForm({ step, isStart, catalog, decisions, onChange, onRename, onStart, onDelete }) {
  const [id, setId] = useState(step.id);
  const [idError, setIdError] = useState(null);
  const meta = TYPE_META[stepKind(step)];
  const text = (k) => ({ value: step[k] ?? '', onChange: (e) => onChange({ [k]: e.target.value }) });
  const check = (k) => ({ checked: !!step[k], onChange: (e) => onChange({ [k]: e.target.checked || undefined }) });
  const skills = catalog?.skills ?? [];
  const stepSkillList = [...(step.skills ?? []), ...(step.skill ? [step.skill] : [])];
  return (
    <div className="form">
      <div className="form-head">
        <span className={`step-icon type-${step.type}`}><Icon name={meta.icon} size={14} /></span>
        <h2>{meta.label} step</h2>
        {isStart ? <Chip tone="accent"><Icon name="flag" size={11} /> start</Chip> : step.type !== 'end' && <button className="link-btn" onClick={onStart}>Make start</button>}
      </div>
      <p className="muted small">{meta.hint}.</p>

      <Field label="Title"><input {...text('title')} placeholder={step.id} /></Field>
      <Field label="ID" hint={idError ?? 'Used in arrows, logs and model settings.'}>
        <input value={id} onChange={(e) => { setId(e.target.value); setIdError(null); }}
          onBlur={() => { if (id !== step.id && !onRename(id)) { setIdError('Lowercase letters, digits, - and _, and unique.'); setId(step.id); } }} />
      </Field>

      {step.type !== 'end' && (
        <Field label="Runs" hint="A step that depends on a decision is skipped (counting as passed or approved) unless a step decided it. Add decisions in the workflow panel.">
          <select value={step.when ?? ''} onChange={(e) => onChange({ when: e.target.value || undefined })}>
            <option value="">always</option>
            {decisions.map((d) => <option key={d} value={d}>only if {d}</option>)}
            {step.when && !decisions.includes(step.when) && <option value={step.when}>only if {step.when} (missing)</option>}
          </select>
        </Field>
      )}

      {step.type === 'skill' && (
        <>
          <Field label="Skills" hint="One per line: a skill name from .claude/skills/, a pattern such as review-*, or a path to a file or folder of instructions. Leave empty to run the prompt alone.">
            <Lines value={stepSkillList} onChange={(v) => onChange({ skills: v, skill: undefined })} placeholder="build" />
          </Field>
          {skills.length > 0 && (
            <div className="checks small">
              {skills.filter((x) => !stepSkillList.includes(x)).map((x) => (
                <button key={x} type="button" className="link-btn" onClick={() => onChange({ skills: [...stepSkillList, x], skill: undefined })}>+ {x}</button>
              ))}
            </div>
          )}
          <Field label="Prompt" hint={`The step also gets the task, its specs, and the previous step's feedback. ${VARS}`}><textarea rows={5} {...text('prompt')} /></Field>
          <Field label="Session" hint="Builder steps share one resumed session; fresh steps start clean.">
            <select value={step.session ?? 'builder'} onChange={(e) => onChange({ session: e.target.value })}>
              <option value="builder">Builder (resumed)</option>
              <option value="fresh">Fresh</option>
            </select>
          </Field>
          <label className="check"><input type="checkbox" {...check('readOnly')} /> Read-only: reviews and decides, can't edit (always fresh)</label>
          <label className="check"><input type="checkbox" {...check('changes')} /> Point it at the changes so far (git diff since the run started)</label>
          {decisions.length > 0 && (
            <Field label="Decides" hint="This step answers these with true or false. A decision, once true, stays true for the run.">
              <div className="checks">
                {decisions.map((d) => (
                  <label key={d} className="check">
                    <input type="checkbox" checked={(step.decides ?? []).includes(d)}
                      onChange={(e) => { const cur = step.decides ?? []; const v = e.target.checked ? [...cur, d] : cur.filter((x) => x !== d); onChange({ decides: v.length ? v : undefined }); }} /> {d}
                  </label>
                ))}
              </div>
            </Field>
          )}
          <Field label="Extra tools" hint="One per line, on top of config.json tools, e.g. Bash(git commit *) for a commit step.">
            <Lines value={step.tools} onChange={(v) => onChange({ tools: v })} rows={2} placeholder="(none)" />
          </Field>
          <Field label="Model" hint="Optional. Overrides config.json models."><input {...text('model')} placeholder="(from config)" /></Field>
        </>
      )}

      {step.type === 'command' && (
        <Field label="Command" hint={`Runs in the repo root; exit 0 is pass. ${VARS}`}><input className="mono" {...text('run')} /></Field>
      )}

      {step.type === 'gate' && (
        <>
          <Field label="Message" hint={`What the person should check. ${VARS}`}><textarea rows={3} {...text('message')} /></Field>
          <Field label="Show file" hint="Optional. A file in the task's run folder to show with the decision, e.g. suggestions.md."><input className="mono" {...text('file')} placeholder="(none)" /></Field>
          <p className="muted small">People approve, or request changes if the gate has a <em>changes</em> arrow. The decision is kept with the run; notes become checkboxes under the task in tasks.md.</p>
        </>
      )}

      {step.type === 'end' && (
        <label className="check"><input type="checkbox" {...check('keep')} /> Keep the run folder (state, log, feedback) when the run ends</label>
      )}

      <div className="form-foot"><Button tone="ghost" icon="trash" onClick={onDelete}>Delete step</Button></div>
    </div>
  );
}

function EdgeForm({ edge, wf, catalog, onChange, onDelete }) {
  const from = wf.nodes.find((n) => n.id === edge.from);
  const to = wf.nodes.find((n) => n.id === edge.to);
  const outcomes = catalog?.stepTypes[from?.type]?.outcomes ?? [];
  return (
    <div className="form">
      <div className="form-head"><h2>Arrow</h2></div>
      <p className="muted small">{from?.title || edge.from} → {to?.title || edge.to}</p>
      <Field label="When the step ends with" hint="Each outcome of a step goes to one place. An outcome without an arrow waits for a person.">
        <select value={edge.on} onChange={(e) => onChange({ on: e.target.value })}>
          {outcomes.map((o) => <option key={o} value={o}>{o}</option>)}
        </select>
      </Field>
      <Field label="Max times" hint="Limit for loops: after this many, the run waits for a person.">
        <input type="number" min={1} value={edge.max ?? ''} placeholder="no limit" onChange={(e) => onChange({ max: e.target.value ? Number(e.target.value) : undefined })} />
      </Field>
      <div className="form-foot"><Button tone="ghost" icon="trash" onClick={onDelete}>Delete arrow</Button></div>
    </div>
  );
}

function WorkflowForm({ wf, onChange }) {
  const decisions = Object.entries(wf.decisions ?? {});
  /** Replace the decisions, renaming references in steps when a name changes. */
  const setDecisions = (entries, rename) => {
    const nodes = rename ? wf.nodes.map((n) => ({
      ...n,
      ...(n.when === rename[0] ? { when: rename[1] } : {}),
      ...(n.decides ? { decides: n.decides.map((d) => (d === rename[0] ? rename[1] : d)) } : {}),
    })) : wf.nodes;
    onChange({ decisions: entries.length ? Object.fromEntries(entries) : undefined, nodes });
  };
  return (
    <div className="form">
      <div className="form-head"><h2>Workflow</h2></div>
      <Field label="Description"><textarea rows={3} value={wf.description ?? ''} onChange={(e) => onChange({ description: e.target.value })} /></Field>
      <div className="field">
        <span className="field-label">Decisions</span>
        <span className="field-hint">Questions a step answers for each task (pick it under "Decides"); steps set to "only if" one are skipped unless it's true. Say when it applies.</span>
        {decisions.map(([name, why], i) => (
          <div key={i} className="decision-row">
            <input className="mono" value={name} aria-label="Decision name"
              onChange={(e) => { const v = e.target.value.toLowerCase().replace(/[^a-z0-9_]/g, '_'); setDecisions(decisions.map((d, k) => (k === i ? [v, d[1]] : d)), [name, v]); }} />
            <textarea rows={2} value={why} aria-label="When it applies" onChange={(e) => setDecisions(decisions.map((d, k) => (k === i ? [d[0], e.target.value] : d)))} />
            <button type="button" className="link-btn" onClick={() => setDecisions(decisions.filter((_, k) => k !== i))}>Remove</button>
          </div>
        ))}
        <button type="button" className="link-btn" onClick={() => {
          let n = 'decision';
          for (let k = 2; wf.decisions?.[n] !== undefined; k++) n = `decision_${k}`;
          setDecisions([...decisions, [n, '']]);
        }}>+ Add a decision</button>
      </div>
      <div className="help">
        <p><strong>How it runs.</strong> <code>sgb run &lt;N&gt;</code> starts at the step with the flag and follows the arrow for each outcome. Each step's feedback goes to the next. Gates wait for a person: approve or request changes in <em>Active Runs</em>, or with <code>sgb approve</code> / <code>sgb changes</code>. Nothing commits unless a step does (e.g. a step with the <code>commit</code> skill).</p>
        <p><strong>Pick a workflow for a task</strong> with a <code>Workflow: &lt;name&gt;</code> line under its heading in tasks.md, or <code>sgb new "&lt;title&gt;" --workflow &lt;name&gt;</code>.</p>
        <p className="muted small">Select a step or arrow to edit it.</p>
      </div>
    </div>
  );
}
