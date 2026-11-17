// Small shared pieces: icons, chips, buttons, markdown, formatting.
import { useState } from 'react';
import Markdown from 'react-markdown';
import remarkGfm from 'remark-gfm';

const ICONS = {
  logo: 'M5 7h14M5 12h9M5 17h14',
  check: 'M5 12.5l4.5 4.5L19 7.5',
  x: 'M6 6l12 12M18 6L6 18',
  play: 'M8 5.5v13l10.5-6.5z',
  sun: 'M12 4V2M12 22v-2M4 12H2M22 12h-2M5.6 5.6L4.2 4.2M19.8 19.8l-1.4-1.4M5.6 18.4l-1.4 1.4M19.8 4.2l-1.4 1.4M12 7a5 5 0 100 10 5 5 0 000-10z',
  moon: 'M20 14.5A8 8 0 019.5 4 8 8 0 1020 14.5z',
  auto: 'M12 3a9 9 0 100 18V3z M12 3a9 9 0 010 18',
  edit: 'M4 20h4L19 9l-4-4L4 16v4z',
  alert: 'M12 8v5M12 16.5v.5M10.3 3.9L2.4 18a2 2 0 001.7 3h15.8a2 2 0 001.7-3L13.7 3.9a2 2 0 00-3.4 0z',
  plus: 'M12 5v14M5 12h14',
  trash: 'M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13',
  copy: 'M8 8h12v12H8zM4 16V4h12',
  save: 'M5 4h11l3 3v13H5zM8 4v5h7V4M8 20v-6h8v6',
  skill: 'M12 3l1.8 5.2L19 10l-5.2 1.8L12 17l-1.8-5.2L5 10l5.2-1.8z',
  review: 'M3 12s3.5-6 9-6 9 6 9 6-3.5 6-9 6-9-6-9-6zM12 9.5a2.5 2.5 0 100 5 2.5 2.5 0 000-5z',
  command: 'M5 7l5 5-5 5M12 17h7',
  parallel: 'M3 12h5M8 12l4-5h8M8 12l4 5h8',
  workflow: 'M4 4h7v7H4zM13 13h7v7h-7zM7.5 11v5.5H13',
  gate: 'M6 21V8a6 6 0 0112 0v13M3 21h18',
  end: 'M5 12.5l4.5 4.5L19 7.5',
  flag: 'M5 21V4M5 4h11l-2 4 2 4H5',
};

export function Icon({ name, size = 16 }) {
  return (
    <svg className="icon" width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      <path d={ICONS[name] ?? ''} />
    </svg>
  );
}

export function Chip({ tone = 'neutral', children, title }) {
  return <span className={`chip chip-${tone}`} title={title}>{children}</span>;
}

export function Button({ tone = 'default', busy, children, icon, ...rest }) {
  return (
    <button className={`btn btn-${tone}`} disabled={busy || rest.disabled} {...rest}>
      {busy ? <span className="spinner" aria-hidden /> : icon ? <Icon name={icon} /> : null}
      {children != null && <span>{children}</span>}
    </button>
  );
}

export function ErrorNote({ error }) {
  if (!error) return null;
  return <div className="error-note" role="alert"><Icon name="alert" /> <span>{error.message ?? String(error)}</span></div>;
}

export function money(n) {
  if (!n) return '$0';
  return n < 0.1 ? `$${n.toFixed(3)}` : `$${n.toFixed(2)}`;
}

export function ago(ms) {
  if (!ms) return '—';
  const s = Math.max(0, (Date.now() - ms) / 1000);
  if (s < 45) return 'just now';
  if (s < 3600) return `${Math.round(s / 60)}m ago`;
  if (s < 86400) return `${Math.round(s / 3600)}h ago`;
  return `${Math.round(s / 86400)}d ago`;
}

/** Rendered markdown (no raw HTML), frontmatter shown as chips. */
export function Doc({ text }) {
  const [open, setOpen] = useState(false);
  if (text == null) return <p className="muted small">The file doesn't exist yet.</p>;
  const m = text.match(/^---\n([\s\S]*?)\n---\n?/);
  const fm = m ? m[1].split('\n').map((l) => l.split(/:(.*)/s).map((x) => x.trim())).filter((p) => p[0]) : [];
  const body = m ? text.slice(m[0].length) : text;
  const long = body.length > 600;
  return (
    <div className="doc-wrap">
      {fm.length > 0 && <div className="doc-meta">{fm.map(([k, v]) => <Chip key={k}>{k}: {v}</Chip>)}</div>}
      <div className={`doc ${long && !open ? 'doc-clamped' : ''}`}>
        <Markdown remarkPlugins={[remarkGfm]} components={{ a: ({ node, ...p }) => <a {...p} target="_blank" rel="noreferrer noopener" />, img: () => null }}>
          {body}
        </Markdown>
      </div>
      {long && <button className="link-btn" onClick={() => setOpen(!open)}>{open ? 'Show less' : 'Show all'}</button>}
    </div>
  );
}
