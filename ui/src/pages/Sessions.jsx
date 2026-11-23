/**
 * The Sessions tab: the repo's Claude Code sessions, newest first, with the ones active right
 * now on top and a resume command for each.
 */
import { GitBranch, MessagesSquare } from 'lucide-react';
import { useEffect, useState } from 'react';
import { Badge, CopyCommand, Empty } from '../components/ui.jsx';
import { ago, api } from '../lib.js';

/**
 * The Sessions tab.
 *
 * @param {object} props - Its props.
 * @param {boolean} props.available - Whether the server can see Claude Code's project folder.
 * @returns {import('react').ReactNode} The tab.
 */
export function Sessions({ available }) {
  const [sessions, setSessions] = useState(/** @type {any[] | null} */ (null));

  useEffect(() => {
    let live = true;
    /**
     * Loads the sessions, and again every few seconds.
     */
    const load = () => { api('sessions').then((res) => { if (live) setSessions(res.sessions); }).catch(() => {}); };
    load();
    const timer = setInterval(load, 5000);
    return () => { live = false; clearInterval(timer); };
  }, []);

  if (!available) {
    return (
      <Empty icon={<MessagesSquare size={20} />} title="Sessions aren't visible here">
        This page can't see Claude Code's records for this repo. In Docker, mount your Claude folder's projects, read-only:
        <code className="mt-2 block font-mono text-[12px] text-foreground">-v ~/.claude/projects:/claude/projects:ro</code>
      </Empty>
    );
  }
  if (sessions && !sessions.length) {
    return <Empty icon={<MessagesSquare size={20} />} title="No sessions yet">Claude Code sessions in this repo show up here.</Empty>;
  }

  const active = sessions?.filter((s) => s.active) ?? [];
  const recent = sessions?.filter((s) => !s.active) ?? [];

  return (
    <div className="h-full overflow-y-auto">
      <div className="mx-auto max-w-4xl space-y-10 px-8 py-10">
        <div className="space-y-1">
          <h1 className="text-[20px] font-semibold tracking-tight">Sessions</h1>
          <p className="text-[13px] text-muted">Claude Code sessions in this repo. Resume one in a terminal to carry on where it stopped.</p>
        </div>
        {active.length > 0 && <SessionList title="Active now" sessions={active} />}
        {recent.length > 0 && <SessionList title="Recent" sessions={recent} />}
      </div>
    </div>
  );
}

/**
 * A titled list of sessions.
 *
 * @param {object} props - Its props.
 * @param {string} props.title - The heading.
 * @param {any[]} props.sessions - The sessions.
 * @returns {import('react').ReactNode} The list.
 */
function SessionList({ title, sessions }) {
  return (
    <section className="space-y-3">
      <h2 className="text-[11.5px] font-semibold uppercase tracking-[0.06em] text-subtle">{title}</h2>
      <div className="divide-y divide-border overflow-hidden rounded-xl border border-border bg-panel shadow-[var(--shadow)]">
        {sessions.map((session) => (
          <div key={session.id} className="flex items-center gap-5 px-5 py-4">
            <div className="min-w-0 flex-1 space-y-1.5">
              <div className="flex items-center gap-2.5">
                {session.active && <span className="pulse-ring size-2 shrink-0 rounded-full bg-success" title="Active in the last two minutes" />}
                <span className="truncate text-[13.5px] font-medium">{session.title || 'Untitled session'}</span>
              </div>
              <div className="flex items-center gap-3 text-[12px] text-subtle">
                {session.branch && <span className="flex items-center gap-1"><GitBranch size={12} />{session.branch}</span>}
                <span>started {ago(session.started)}</span>
                <span>updated {ago(session.updated)}</span>
                {session.active && <Badge tone="success">active</Badge>}
              </div>
            </div>
            <CopyCommand text={`claude --resume ${session.id}`} className="w-[23rem] shrink-0" />
          </div>
        ))}
      </div>
    </section>
  );
}
