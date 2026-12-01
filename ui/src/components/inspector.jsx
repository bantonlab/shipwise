/**
 * The panel beside the canvas: the selected node's settings, the selected edge's, or, with
 * nothing selected, the workflow's own.
 */
import { ArrowUp, Braces, Plus, Trash2, X } from 'lucide-react';
import { Fragment, useRef, useState } from 'react';
import { KIND_META } from './canvas.jsx';
import { Badge, Button, Field, Input, Section, Segmented, Select, Textarea } from './ui.jsx';
import { outcomesFor, placeholdersFor, setSkills, skillsOf } from '../flow.js';
import { cx } from '../lib.js';

/**
 * A text area for text that takes placeholders; while it's focused, the placeholders it can use
 * show under it, and clicking one inserts it at the cursor.
 *
 * @param {object} props - Its props.
 * @param {string} props.label - The label.
 * @param {string} [props.hint] - Help under it.
 * @param {string} props.value - The text.
 * @param {(value: string) => void} props.onChange - Called with new text.
 * @param {{ group: string, later: boolean, items: import('../flow.js').Placeholder[] }[]} props.placeholders
 *   - What it can use.
 * @param {string} [props.placeholder] - Shown when empty.
 * @param {string} [props.className] - More classes for the text area.
 * @returns {import('react').ReactNode} The field.
 */
export function TemplateField({ label, hint, value, onChange, placeholders, placeholder, className }) {
  const ref = useRef(/** @type {HTMLTextAreaElement | null} */ (null));
  const [focused, setFocused] = useState(false);
  const [hovered, setHovered] = useState(/** @type {import('../flow.js').Placeholder | null} */ (null));

  /**
   * Inserts a placeholder where the cursor is.
   *
   * @param {string} name - The placeholder, without braces.
   */
  const insert = (name) => {
    const area = ref.current;
    const text = `{{${name}}}`;
    const at = area?.selectionStart ?? value.length;
    const end = area?.selectionEnd ?? at;
    onChange(`${value.slice(0, at)}${text}${value.slice(end)}`);
    requestAnimationFrame(() => area?.setSelectionRange(at + text.length, at + text.length));
  };

  return (
    <div className="space-y-1.5">
      <Field label={label} hint={focused ? undefined : hint}>
        <Textarea
          ref={ref}
          value={value}
          placeholder={placeholder}
          onChange={(event) => onChange(event.target.value)}
          onFocus={() => setFocused(true)}
          onBlur={() => setFocused(false)}
          className={className}
        />
      </Field>
      {focused && (
        <div className="space-y-1.5 rounded-lg border border-border bg-surface p-2.5">
          <div className="flex items-center gap-1.5 text-[11px] font-medium text-subtle"><Braces size={12} /> Insert what earlier steps returned</div>
          <div className="grid grid-cols-[minmax(0,7.5rem)_1fr] items-baseline gap-x-3 gap-y-1.5">
            <div className="border-b border-border pb-1 text-[10.5px] font-semibold uppercase tracking-wide text-subtle">Step</div>
            <div className="border-b border-border pb-1 text-[10.5px] font-semibold uppercase tracking-wide text-subtle">Its values</div>
            {placeholders.map((group, index) => (
              <Fragment key={group.group}>
                {group.later && !placeholders[index - 1]?.later && (
                  <div className="col-span-2 border-t border-border pt-1.5 text-[11px] leading-snug text-subtle">
                    Only on a repeat pass, after the run loops back here. Empty the first time.
                  </div>
                )}
                <div className={cx('truncate text-[11.5px] text-muted', group.later && 'opacity-60')} title={group.group}>
                  {group.group}
                </div>
                <div className={cx('flex flex-wrap gap-1', group.later && 'opacity-60')}>
                  {group.items.map((item) => (
                    <button
                      key={item.ref}
                      type="button"
                      onMouseDown={(event) => event.preventDefault()}
                      onClick={() => insert(item.ref)}
                      onMouseEnter={() => setHovered(item)}
                      onMouseLeave={() => setHovered(null)}
                      title={item.hint}
                      className="rounded-md bg-accent-soft px-1.5 py-px font-mono text-[11px] text-accent hover:opacity-80 cursor-pointer"
                    >
                      {item.ref.includes('.') ? item.ref.slice(item.ref.indexOf('.') + 1) : item.ref}
                    </button>
                  ))}
                </div>
              </Fragment>
            ))}
          </div>
          <p className="min-h-8 border-t border-border pt-1.5 text-[11.5px] leading-snug text-muted">
            {hovered
              ? <><code className="font-mono text-accent">{`{{${hovered.ref}}}`}</code> {hovered.hint}</>
              : 'Hover a value to see what it holds; click to insert it.'}
          </p>
        </div>
      )}
    </div>
  );
}

/**
 * The skills an agent follows, in order, and a select to add another: the repo's skills, then
 * installed ones by pack.
 *
 * @param {object} props - Its props.
 * @param {string[]} props.value - The chosen skills, in order.
 * @param {(value: string[]) => void} props.onChange - Called with the new list.
 * @param {any[]} props.skills - The skills the server offers.
 * @returns {import('react').ReactNode} The picker.
 */
export function SkillsPicker({ value, onChange, skills }) {
  const byName = new Map(skills.map((skill) => [skill.name, skill]));
  /** @type {Map<string, any[]>} */
  const groups = new Map();
  for (const skill of skills) {
    if (value.includes(skill.name)) continue;
    const group = skill.source === 'repo' ? 'This repo' : `Installed: ${skill.source}`;
    groups.set(group, [...(groups.get(group) ?? []), skill]);
  }
  /**
   * Moves a skill one place earlier.
   *
   * @param {number} index - Which.
   */
  const raise = (index) => {
    const next = [...value];
    [next[index - 1], next[index]] = [next[index], next[index - 1]];
    onChange(next);
  };

  return (
    <div className="space-y-1.5">
      {value.map((name, index) => {
        const known = byName.get(name);
        return (
          <div key={name} className="flex items-center gap-1 rounded-lg border border-border bg-surface py-0.5 pl-2.5 pr-0.5">
            <span className="w-4 shrink-0 text-[11px] tabular-nums text-subtle">{index + 1}</span>
            <span className="min-w-0 flex-1 truncate font-mono text-[12px]" title={known?.description ?? `${name} isn't installed here`}>
              {name}
            </span>
            {!known && <Badge tone="warning">not found here</Badge>}
            {index > 0 && (
              <Button size="icon" variant="ghost" title="Follow it earlier" onClick={() => raise(index)}><ArrowUp size={13} /></Button>
            )}
            <Button size="icon" variant="ghost" title="Remove" onClick={() => onChange(value.filter((each) => each !== name))}>
              <X size={13} />
            </Button>
          </div>
        );
      })}
      <Select value="" onChange={(event) => { if (event.target.value) onChange([...value, event.target.value]); }}>
        <option value="">{value.length ? 'Add another skill…' : 'Add a skill…'}</option>
        {[...groups].map(([group, items]) => (
          <optgroup key={group} label={group}>
            {items.map((skill) => (
              <option key={skill.name} value={skill.name} disabled={skill.typedOnly} title={skill.description}>
                {skill.typedOnly ? `${skill.name} (typed only)` : skill.name}
              </option>
            ))}
          </optgroup>
        ))}
      </Select>
    </div>
  );
}

/**
 * The output fields editor.
 *
 * @param {object} props - Its props.
 * @param {any[]} props.outputs - The fields.
 * @param {string[]} props.types - The field types.
 * @param {(outputs: any[]) => void} props.onChange - Called with the new fields.
 * @returns {import('react').ReactNode} The editor.
 */
function OutputsEditor({ outputs, types, onChange }) {
  /**
   * Changes one field.
   *
   * @param {number} index - Which.
   * @param {object} patch - What changes.
   */
  const set = (index, patch) => { onChange(outputs.map((field, at) => (at === index ? { ...field, ...patch } : field))); };

  return (
    <div className="space-y-2">
      {outputs.map((field, index) => (
        <div key={index} className="space-y-2 rounded-lg border border-border p-2.5">
          <div className="flex gap-2">
            <Input value={field.name} placeholder="name" onChange={(e) => set(index, { name: e.target.value })} className="min-w-0 flex-1 font-mono text-[12px]" />
            <div className="w-32 shrink-0">
              <Select value={field.type ?? 'text'} onChange={(e) => set(index, { type: e.target.value })}>
                {types.map((type) => <option key={type} value={type}>{type}</option>)}
              </Select>
            </div>
            <Button size="icon" variant="ghost" title="Remove" onClick={() => onChange(outputs.filter((_, at) => at !== index))}>
              <X size={14} />
            </Button>
          </div>
          <Input value={field.description ?? ''} placeholder="What goes in it" onChange={(e) => set(index, { description: e.target.value || undefined })} />
        </div>
      ))}
      <Button size="sm" variant="ghost" onClick={() => onChange([...outputs, { name: `field${outputs.length + 1}`, type: 'text' }])}>
        <Plus size={13} /> Add a field
      </Button>
    </div>
  );
}

/**
 * The model and effort options.
 *
 * @param {object} props - Its props.
 * @param {any} props.node - The node.
 * @param {any} props.catalog - The server's catalog.
 * @param {(patch: object) => void} props.set - Changes the node.
 * @returns {import('react').ReactNode} The options.
 */
function ModelOptions({ node, catalog, set }) {
  return (
    <div className="grid grid-cols-2 gap-3">
      <Field label="Model" hint={catalog.models.length ? undefined : 'The repo lists none yet: "models" in .shipwise/config.json.'}>
        <Select value={node.model ?? ''} onChange={(e) => set({ model: e.target.value || undefined })}>
          <option value="">Session's</option>
          {catalog.models.map((/** @type {string} */ m) => <option key={m} value={m}>{m}</option>)}
          {node.model && !catalog.models.includes(node.model) && (
            <option value={node.model}>{node.model} (not in the repo's models)</option>
          )}
        </Select>
      </Field>
      <Field label="Effort">
        <Select value={node.effort ?? ''} onChange={(e) => set({ effort: e.target.value || undefined })}>
          <option value="">Session's</option>
          {catalog.efforts.map((/** @type {string} */ m) => <option key={m} value={m}>{m}</option>)}
        </Select>
      </Field>
    </div>
  );
}

/**
 * The selected node's settings.
 *
 * @param {object} props - Its props.
 * @param {any} props.flow - The workflow.
 * @param {any} props.node - The node.
 * @param {(fn: (node: any) => void) => void} props.update - Changes the node in place.
 * @param {() => void} props.remove - Deletes it.
 * @param {any[]} props.skills - The skills on offer.
 * @param {any} props.catalog - The server's catalog.
 * @param {string[]} props.problems - Its problems.
 * @returns {import('react').ReactNode} The panel.
 */
export function NodeInspector({ flow, node, update, remove, skills, catalog, problems }) {
  const meta = KIND_META[node.kind];
  const Icon = meta.icon;
  const placeholders = placeholdersFor(flow, node.id);
  /**
   * Sets some of the node's fields; undefined removes one.
   *
   * @param {Record<string, any>} patch - The fields.
   */
  const set = (patch) => {
    update((target) => {
      for (const [key, value] of Object.entries(patch)) {
        if (value === undefined || value === '') delete target[key];
        else target[key] = value;
      }
    });
  };
  const branches = flow.edges.some((/** @type {any} */ e) => e.from === node.id && (e.on === 'pass' || e.on === 'fail'));
  const agentsBefore = placeholders.length > 1
    ? flow.nodes.filter((/** @type {any} */ n) => n.kind === 'agent' && n.id !== node.id)
    : [];

  return (
    <div>
      <div className="flex items-start gap-3 px-5 pb-4 pt-5">
        <div className={cx('grid size-9 shrink-0 place-items-center rounded-lg', meta.tile)}><Icon size={17} /></div>
        <div className="min-w-0 flex-1">
          <input
            value={node.title ?? ''}
            onChange={(e) => set({ title: e.target.value })}
            className="w-full bg-transparent text-[15px] font-semibold outline-none placeholder:text-subtle"
            placeholder="Untitled"
          />
          <div className="text-[12px] text-subtle">{meta.label} · <span className="font-mono">{node.id}</span></div>
        </div>
        {node.kind !== 'start' && (
          <Button size="icon" variant="ghost" title="Delete node" onClick={remove}><Trash2 size={15} /></Button>
        )}
      </div>

      {problems.length > 0 && (
        <div className="mx-5 mb-4 space-y-1 rounded-lg border border-danger/25 bg-danger-soft p-3 text-[12.5px] text-danger">
          {problems.map((problem) => <div key={problem}>{problem.replace(/^"[^"]*"[,:]?\s*/, '')}</div>)}
        </div>
      )}

      {node.kind === 'start' && (
        <Section title="Start">
          <p className="text-[13px] leading-relaxed text-muted">
            A run starts here with its task: <code className="font-mono text-foreground">run {flow.name} on &lt;task&gt;</code>.
            Every node can use it as <code className="font-mono text-accent">{'{{task}}'}</code>.
          </p>
        </Section>
      )}

      {node.kind === 'end' && (
        <Section title="End">
          <p className="text-[13px] leading-relaxed text-muted">The run finishes here, and Claude Code summarizes it for you.</p>
        </Section>
      )}

      {node.kind === 'agent' && (
        <>
          <Section title="Context">
            <Segmented
              value={node.context ?? 'fresh'}
              onChange={(context) => set({ context, from: context === 'continue' ? node.from : undefined })}
              options={[
                { value: 'fresh', label: 'Fresh', title: 'A new agent with the task and this prompt' },
                { value: 'handoff', label: 'Handoff', title: 'A new agent, handed a brief from earlier steps' },
                { value: 'continue', label: 'Continue', title: 'The same agent as an earlier node, with all it knows' },
              ]}
            />
            {(node.context ?? 'fresh') === 'fresh' && (
              <p className="text-[12.5px] leading-relaxed text-muted">A new agent. It gets CLAUDE.md, the task and this node's prompt, nothing else.</p>
            )}
            {node.context === 'handoff' && (
              <TemplateField
                label="Handoff brief"
                hint="What it's told about earlier steps, such as the commit to look at."
                value={node.brief ?? ''}
                onChange={(brief) => set({ brief })}
                placeholders={placeholders}
                placeholder="Look at the commit just made: {{commit.commit}}"
                className="min-h-20"
              />
            )}
            {node.context === 'continue' && (
              <Field label="Continue the agent from" hint="It keeps everything it read and did there; this prompt is its next message.">
                <Select value={node.from ?? ''} onChange={(e) => set({ from: e.target.value || undefined })}>
                  <option value="">Pick a node…</option>
                  {agentsBefore.map((/** @type {any} */ n) => <option key={n.id} value={n.id}>{n.title || n.id}</option>)}
                </Select>
              </Field>
            )}
          </Section>
          <Section title="Instructions">
            {/* not a Field: a label around the picker's buttons would press one on any click */}
            <div className="space-y-1.5">
              <div className="text-[12px] font-medium text-muted">Skills</div>
              <SkillsPicker value={skillsOf(node)} onChange={(list) => update((target) => setSkills(target, list))} skills={skills} />
              <p className="text-[12px] leading-snug text-subtle">
                The agent follows each: the repo's copy, or an installed one by name. Where they disagree, the first wins.
              </p>
            </div>
            <TemplateField
              label="Prompt"
              value={node.prompt ?? ''}
              onChange={(prompt) => set({ prompt })}
              placeholders={placeholders}
              placeholder="What this agent does"
              className="min-h-36"
            />
          </Section>
          <Section title="Output">
            {branches || node.decides ? (
              <Field
                label="Pass/Fail"
                hint={branches && !node.decides
                  ? 'Required: it has a pass or fail edge. A yes/no question it answers; yes takes pass, no takes fail.'
                  : 'A yes/no question it answers. Yes takes the pass edge, no the fail edge.'}
              >
                <Input
                  value={node.decides ?? ''}
                  placeholder="Did every check pass?"
                  aria-invalid={branches && !node.decides}
                  onChange={(e) => set({ decides: e.target.value || undefined })}
                  className={cx(branches && !node.decides && '!border-danger')}
                />
              </Field>
            ) : (
              <p className="text-[12px] text-subtle">To branch, drag its pass or fail tab on the canvas to the next step.</p>
            )}
            <div className="space-y-1.5">
              <div className="text-[12px] font-medium text-muted">Fields</div>
              <p className="text-[12px] text-subtle">Always returns a summary. Add fields later nodes need, such as the commit hash.</p>
              <OutputsEditor outputs={node.outputs ?? []} types={catalog.outputTypes} onChange={(outputs) => set({ outputs: outputs.length ? outputs : undefined })} />
            </div>
          </Section>
          <Section title="Model"><ModelOptions node={node} catalog={catalog} set={set} /></Section>
        </>
      )}

      {node.kind === 'parallel' && (
        <ParallelSettings node={node} set={set} update={update} skills={skills} catalog={catalog} placeholders={placeholders} />
      )}

      {node.kind === 'command' && (
        <Section title="Command">
          <Field label="Run" hint="In the repo, with Bash. It passes when it exits 0.">
            <Input value={node.run ?? ''} onChange={(e) => set({ run: e.target.value })} className="font-mono text-[12px]" />
          </Field>
        </Section>
      )}

      {node.kind === 'gate' && (
        <Section title="Your review">
          <TemplateField
            label="Question"
            hint="Claude Code asks you this, with a recap of the run. You approve or ask for changes."
            value={node.question ?? ''}
            onChange={(question) => set({ question })}
            placeholders={placeholders}
            className="min-h-32"
          />
        </Section>
      )}
    </div>
  );
}

/**
 * A parallel node's settings: its agents and its skeptics.
 *
 * @param {object} props - Its props.
 * @param {any} props.node - The node.
 * @param {(patch: Record<string, any>) => void} props.set - Sets fields.
 * @param {(fn: (node: any) => void) => void} props.update - Changes the node in place.
 * @param {any[]} props.skills - The skills on offer.
 * @param {any} props.catalog - The server's catalog.
 * @param {{ group: string, later: boolean, items: import('../flow.js').Placeholder[] }[]} props.placeholders - What its texts can use.
 * @returns {import('react').ReactNode} The settings.
 */
function ParallelSettings({ node, set, update, skills, catalog, placeholders }) {
  const agents = node.agents ?? [];
  const lists = (node.outputs ?? []).filter((/** @type {any} */ f) => f.type.startsWith('list'));

  return (
    <>
      <Section title="Shared brief">
        <TemplateField
          label="Every agent is told"
          hint="Optional. Runs as a Claude Code workflow: each agent starts fresh."
          value={node.brief ?? ''}
          onChange={(brief) => set({ brief: brief || undefined })}
          placeholders={placeholders}
          className="min-h-20"
        />
      </Section>
      <Section
        title={`Agents · ${agents.length}`}
        aside={(
          <Button size="sm" variant="ghost" onClick={() => update((n) => { n.agents = [...(n.agents ?? []), { label: `agent ${agents.length + 1}`, prompt: '' }]; })}>
            <Plus size={13} /> Add
          </Button>
        )}
      >
        {agents.map((/** @type {any} */ agent, /** @type {number} */ index) => (
          <div key={index} className="space-y-2 rounded-lg border border-border p-3">
            <div className="flex gap-2">
              <Input value={agent.label ?? ''} placeholder="label" onChange={(e) => update((n) => { n.agents[index].label = e.target.value; })} />
              <Button size="icon" variant="ghost" title="Remove agent" onClick={() => update((n) => { n.agents.splice(index, 1); })}><X size={14} /></Button>
            </div>
            <SkillsPicker value={skillsOf(agent)} skills={skills} onChange={(list) => update((n) => setSkills(n.agents[index], list))} />
            <TemplateField
              label="Prompt"
              value={agent.prompt ?? ''}
              onChange={(prompt) => update((n) => { n.agents[index].prompt = prompt; })}
              placeholders={placeholders}
              className="min-h-20"
            />
          </div>
        ))}
      </Section>
      <Section title="Output">
        <OutputsEditor outputs={node.outputs ?? []} types={catalog.outputTypes} onChange={(outputs) => set({ outputs: outputs.length ? outputs : undefined })} />
      </Section>
      <Section
        title="Skeptics"
        aside={(
          <label className="flex items-center gap-2 text-[12.5px] text-muted">
            <input
              type="checkbox"
              checked={Boolean(node.verify)}
              className="accent-[var(--accent)]"
              onChange={(e) => set({
                verify: e.target.checked
                  ? { field: lists[0]?.name ?? '', votes: 3, prompt: 'Check this finding against the code and try to refute it.' }
                  : undefined,
              })}
            />
            Verify findings
          </label>
        )}
      >
        {node.verify ? (
          <>
            <div className="grid grid-cols-[1fr_88px] gap-3">
              <Field label="Vote on each item of">
                <Select value={node.verify.field} onChange={(e) => update((n) => { n.verify.field = e.target.value; })}>
                  <option value="">Pick a list field…</option>
                  {lists.map((/** @type {any} */ f) => <option key={f.name} value={f.name}>{f.name}</option>)}
                </Select>
              </Field>
              <Field label="Skeptics">
                <Input type="number" min={1} max={9} value={node.verify.votes} onChange={(e) => update((n) => { n.verify.votes = Number(e.target.value); })} />
              </Field>
            </div>
            <TemplateField
              label="Skeptic's prompt"
              value={node.verify.prompt}
              onChange={(prompt) => update((n) => { n.verify.prompt = prompt; })}
              placeholders={placeholders}
              className="min-h-20"
            />
            <p className="text-[12px] text-subtle">An item stays when most skeptics uphold it. The node passes when none stay.</p>
          </>
        ) : (
          <p className="text-[12.5px] text-muted">Off: the agents' results go on as they are.</p>
        )}
      </Section>
      <Section title="Model"><ModelOptions node={node} catalog={catalog} set={set} /></Section>
    </>
  );
}

/**
 * The selected edge's settings.
 *
 * @param {object} props - Its props.
 * @param {any} props.flow - The workflow.
 * @param {any} props.edge - The edge.
 * @param {(fn: (edge: any) => void) => void} props.update - Changes the edge in place.
 * @param {() => void} props.remove - Deletes it.
 * @returns {import('react').ReactNode} The panel.
 */
export function EdgeInspector({ flow, edge, update, remove }) {
  const from = flow.nodes.find((/** @type {any} */ n) => n.id === edge.from);
  const to = flow.nodes.find((/** @type {any} */ n) => n.id === edge.to);
  const outcomes = outcomesFor(from);
  const help = /** @type {Record<string, string>} */ ({
    next: 'Always taken.',
    pass: 'Taken when the node passes.',
    fail: 'Taken when the node fails.',
    approved: 'Taken when you approve.',
    changes: 'Taken when you ask for changes. Your words are {{node.feedback}}.',
  });

  return (
    <div>
      <div className="flex items-start gap-3 px-5 pb-4 pt-5">
        <div className="min-w-0 flex-1">
          <div className="text-[15px] font-semibold">Transition</div>
          <div className="truncate text-[12.5px] text-muted">{from?.title ?? edge.from} → {to?.title ?? edge.to}</div>
        </div>
        <Button size="icon" variant="ghost" title="Delete transition" onClick={remove}><Trash2 size={15} /></Button>
      </div>
      <Section title="When">
        <Segmented
          value={edge.on}
          onChange={(on) => update((e) => { e.on = on; })}
          options={(outcomes.includes(edge.on) ? outcomes : [edge.on, ...outcomes]).map((o) => ({ value: o, label: o }))}
        />
        <p className="text-[12.5px] text-muted">{help[edge.on]}</p>
      </Section>
      <Section title="Limit">
        <Field label="Most times a run can take it" hint="One more stops the run as stuck, and Claude Code asks you where to go. Empty for no limit.">
          <Input
            type="number"
            min={1}
            max={20}
            value={edge.max ?? ''}
            placeholder="No limit"
            onChange={(e) => update((x) => { if (e.target.value) x.max = Number(e.target.value); else delete x.max; })}
          />
        </Field>
      </Section>
    </div>
  );
}

/**
 * The workflow's own settings: description, when to use it, args.
 *
 * @param {object} props - Its props.
 * @param {any} props.flow - The workflow.
 * @param {(fn: (flow: any) => void) => void} props.update - Changes it in place.
 * @param {() => void} props.onDelete - Deletes the workflow.
 * @param {string[]} props.problems - Problems that aren't any node's.
 * @returns {import('react').ReactNode} The panel.
 */
export function FlowSettings({ flow, update, onDelete, problems }) {
  const args = flow.args ?? [];

  return (
    <div>
      <div className="px-5 pb-4 pt-5">
        <div className="text-[15px] font-semibold">Workflow</div>
        <div className="text-[12.5px] text-muted">Select a node or transition to edit it. Drag from any side of a node to another node to connect them.</div>
      </div>
      {problems.length > 0 && (
        <div className="mx-5 mb-4 space-y-1 rounded-lg border border-danger/25 bg-danger-soft p-3 text-[12.5px] text-danger">
          {problems.map((problem) => <div key={problem}>{problem}</div>)}
        </div>
      )}
      <Section title="About">
        <Field label="Name" hint={`Ask Claude Code to "run ${flow.name} on <task>".`}>
          <Input value={flow.name} disabled className="font-mono text-[12px]" />
        </Field>
        <Field label="Description">
          <Textarea value={flow.description ?? ''} className="min-h-16" onChange={(e) => update((f) => { f.description = e.target.value; })} />
        </Field>
        <Field label="When to use it" hint="Optional. Claude reads it to pick this workflow, and shows it when listing them.">
          <Input value={flow.whenToUse ?? ''} onChange={(e) => update((f) => { if (e.target.value) f.whenToUse = e.target.value; else delete f.whenToUse; })} />
        </Field>
      </Section>
      <Section
        title="Args"
        aside={<Button size="sm" variant="ghost" onClick={() => update((f) => { f.args = [...(f.args ?? []), { name: `arg${args.length + 1}` }]; })}><Plus size={13} /> Add</Button>}
      >
        <p className="text-[12.5px] text-muted">
          Besides the task: <code className="font-mono text-foreground">run {flow.name} key=value … on &lt;task&gt;</code>, used as <code className="font-mono text-accent">{'{{args.key}}'}</code>.
        </p>
        {args.map((/** @type {any} */ arg, /** @type {number} */ index) => (
          <div key={index} className="flex gap-2">
            <Input value={arg.name} className="font-mono text-[12px]" onChange={(e) => update((f) => { f.args[index].name = e.target.value; })} />
            <Input value={arg.default ?? ''} placeholder="default" onChange={(e) => update((f) => { if (e.target.value) f.args[index].default = e.target.value; else delete f.args[index].default; })} />
            <Button size="icon" variant="ghost" title="Remove" onClick={() => update((f) => { f.args.splice(index, 1); })}><X size={14} /></Button>
          </div>
        ))}
      </Section>
      <Section title="Danger zone">
        <Button variant="danger" size="sm" onClick={onDelete}><Trash2 size={13} /> Delete workflow</Button>
      </Section>
      <div className="px-5 pb-6">
        <Badge>{flow.nodes.length} nodes · {flow.edges.length} transitions</Badge>
      </div>
    </div>
  );
}
