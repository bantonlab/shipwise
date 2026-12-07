/**
 * The page's building blocks: monochrome surfaces, hairline borders, tight corners, and one
 * accent colour kept for what's selected, focused or running.
 */
import { Check, Copy } from 'lucide-react';
import { useState } from 'react';
import { cx } from '../lib.js';

/**
 * A button.
 *
 * @param {import('react').ComponentProps<'button'> & {
 *   variant?: 'primary' | 'secondary' | 'ghost' | 'danger', size?: 'sm' | 'md' | 'icon' }} props -
 *   A button's props, with how it looks and how big it is.
 * @returns {import('react').ReactNode} The button.
 */
export function Button({ variant = 'secondary', size = 'md', className, children, ...rest }) {
  const variants = {
    primary: 'bg-foreground text-background hover:opacity-85 border border-transparent',
    secondary: 'bg-panel text-foreground border border-border hover:border-border-strong hover:bg-hover',
    ghost: 'text-muted hover:text-foreground hover:bg-hover border border-transparent',
    danger: 'text-danger hover:bg-danger-soft border border-transparent',
  };
  const sizes = {
    sm: 'h-7 px-2.5 text-[12px] gap-1.5 rounded-md',
    md: 'h-8 px-3 text-[12.5px] gap-2 rounded-md',
    icon: 'h-7 w-7 justify-center rounded-md',
  };

  return (
    <button
      type="button"
      className={cx(
        'inline-flex items-center font-medium whitespace-nowrap transition-colors cursor-pointer',
        'disabled:opacity-40 disabled:pointer-events-none select-none',
        variants[variant], sizes[size], className,
      )}
      {...rest}
    >
      {children}
    </button>
  );
}

const FIELD = 'w-full rounded-md border border-border bg-background px-2.5 text-[12.5px] text-foreground '
  + 'placeholder:text-subtle transition-colors hover:border-border-strong '
  + 'focus:outline-none focus:border-accent focus:ring-2 focus:ring-[var(--ring)]';

/**
 * A one-line text input.
 *
 * @param {import('react').ComponentPropsWithRef<'input'>} props - Its props, passed to the input.
 * @returns {import('react').ReactNode} The input.
 */
export function Input({ className, ...rest }) {
  return <input className={cx(FIELD, 'h-8', className)} {...rest} />;
}

/**
 * A text area.
 *
 * @param {import('react').ComponentPropsWithRef<'textarea'>} props - Its props, passed to the
 *   text area.
 * @returns {import('react').ReactNode} The text area.
 */
export function Textarea({ className, ...rest }) {
  return <textarea className={cx(FIELD, 'py-2 leading-relaxed resize-y min-h-24', className)} {...rest} />;
}

/**
 * A select.
 *
 * @param {import('react').ComponentPropsWithRef<'select'>} props - Its props, passed to the
 *   select.
 * @returns {import('react').ReactNode} The select.
 */
export function Select({ className, children, ...rest }) {
  return (
    <select className={cx(FIELD, 'h-8 pr-8 appearance-none bg-no-repeat select-chevron', className)} {...rest}>
      {children}
    </select>
  );
}

/**
 * A labelled field.
 *
 * @param {object} props - Its props.
 * @param {string} props.label - The label.
 * @param {string} [props.hint] - A line of help under it.
 * @param {import('react').ReactNode} [props.aside] - Something at the label's right.
 * @param {import('react').ReactNode} props.children - The input.
 * @returns {import('react').ReactNode} The field.
 */
export function Field({ label, hint, aside, children }) {
  return (
    <label className="block space-y-1.5">
      <span className="flex items-center justify-between text-[11.5px] font-medium text-muted">
        {label}
        {aside}
      </span>
      {children}
      {hint && <span className="block text-[11.5px] leading-snug text-subtle">{hint}</span>}
    </label>
  );
}

/**
 * A small pill for a status or a kind.
 *
 * @param {object} props - Its props.
 * @param {'neutral' | 'accent' | 'success' | 'warning' | 'danger'} [props.tone] - Its colour.
 * @param {boolean} [props.dot] - Show a dot before the text.
 * @param {string} [props.className] - More classes.
 * @param {import('react').ReactNode} props.children - Its text.
 * @returns {import('react').ReactNode} The badge.
 */
export function Badge({ tone = 'neutral', dot, className, children }) {
  const tones = {
    neutral: 'text-muted',
    accent: 'text-accent',
    success: 'text-success',
    warning: 'text-warning',
    danger: 'text-danger',
  };

  return (
    <span className={cx('inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-sm border border-border px-1.5 py-px font-mono text-[10.5px] font-medium uppercase tracking-[0.06em]', tones[tone], className)}>
      {dot && <span className="size-1.5 rounded-full bg-current" />}
      {children}
    </span>
  );
}

/**
 * A row of buttons that picks one value, like a radio group.
 *
 * @param {object} props - Its props.
 * @param {{ value: string, label: string, title?: string }[]} props.options - The choices.
 * @param {string} props.value - The chosen one.
 * @param {(value: string) => void} props.onChange - Called with a new choice.
 * @returns {import('react').ReactNode} The control.
 */
export function Segmented({ options, value, onChange }) {
  return (
    <div className="flex rounded-md border border-border bg-background p-0.5" role="radiogroup">
      {options.map((option) => (
        <button
          key={option.value}
          type="button"
          role="radio"
          aria-checked={value === option.value}
          title={option.title}
          onClick={() => onChange(option.value)}
          className={cx(
            'flex-1 h-6 rounded-sm text-[12px] font-medium transition-all cursor-pointer',
            value === option.value ? 'bg-raised text-foreground shadow-[var(--shadow)] ring-1 ring-border-strong' : 'text-muted hover:text-foreground',
          )}
        >
          {option.label}
        </button>
      ))}
    </div>
  );
}

/**
 * A command in monospace with a button that copies it.
 *
 * @param {object} props - Its props.
 * @param {string} props.text - What's shown.
 * @param {string} [props.copy] - What's copied, when it differs.
 * @param {string} [props.className] - More classes.
 * @returns {import('react').ReactNode} The command.
 */
export function CopyCommand({ text, copy, className }) {
  const [copied, setCopied] = useState(false);

  /**
   * Copies the command, and shows that it did for a moment.
   */
  const onCopy = async () => {
    try {
      await navigator.clipboard.writeText(copy ?? text);
      setCopied(true);
      setTimeout(() => setCopied(false), 1400);
    } catch {
      // the text is selectable anyway
    }
  };

  return (
    <div className={cx('group flex items-center gap-2 rounded-md border border-border bg-background pl-2.5 pr-0.5 h-8 min-w-0', className)}>
      <span className="font-mono text-[11.5px] text-subtle select-none">$</span>
      <code className="flex-1 truncate font-mono text-[11.5px] text-foreground select-all">{text}</code>
      <button
        type="button"
        onClick={onCopy}
        title={copy && copy !== text ? `Copy: ${copy}` : 'Copy'}
        className="grid size-7 shrink-0 place-items-center rounded-sm text-muted hover:bg-hover hover:text-foreground cursor-pointer"
      >
        {copied ? <Check size={13} className="text-success" /> : <Copy size={13} />}
      </button>
    </div>
  );
}

/**
 * A blank state: a line drawing (or an icon, for an error), a line, and what to do.
 *
 * @param {object} props - Its props.
 * @param {import('react').ReactNode} [props.icon] - An icon, shown instead of the drawing.
 * @param {string} [props.figure] - The drawing's caption, such as "FIG 0.1".
 * @param {string} props.title - The line.
 * @param {import('react').ReactNode} [props.children] - What to do.
 * @returns {import('react').ReactNode} The blank state.
 */
export function Empty({ icon, figure = 'FIG 0.1', title, children }) {
  return (
    <div className="flex h-full flex-col items-center justify-center gap-4 p-10 text-center">
      {icon
        ? <div className="grid size-10 place-items-center rounded-md border border-border bg-panel text-muted">{icon}</div>
        : (
          <div className="relative">
            <span className="absolute -left-10 top-0 font-mono text-[10px] tracking-[0.12em] text-subtle">{figure}</span>
            <IsoStack />
          </div>
        )}
      <div className="text-[15px] font-medium tracking-tight">{title}</div>
      {children && <div className="max-w-sm text-[12.5px] leading-relaxed text-muted">{children}</div>}
    </div>
  );
}

/**
 * A drawing of a workflow as stacked plates in isometric, in hairlines: the steps below, and
 * on top a small graph of three nodes.
 *
 * @returns {import('react').ReactNode} The drawing.
 */
export function IsoStack() {
  const [cx, w, h, t] = [110, 78, 45, 7];
  /**
   * One plate: its top face and the two faces in front, filled so the plates above hide it.
   *
   * @param {number} y - The middle of its top face.
   * @param {boolean} top - Whether it's the top plate, drawn brighter.
   * @returns {import('react').ReactNode} The plate.
   */
  const plate = (y, top) => (
    <g key={y} stroke={top ? 'var(--muted)' : 'var(--edge)'} fill="var(--surface)">
      <path d={`M ${cx - w},${y} L ${cx},${y + h} L ${cx + w},${y} L ${cx + w},${y + t} L ${cx},${y + h + t} L ${cx - w},${y + t} Z`} />
      <path d={`M ${cx},${y + h} L ${cx},${y + h + t}`} />
      <path d={`M ${cx},${y - h} L ${cx + w},${y} L ${cx},${y + h} L ${cx - w},${y} Z`} />
    </g>
  );
  const levels = [118, 104, 90, 76, 52];
  /**
   * A point of the top plate's face, from where it is in the face's own plane.
   *
   * @param {number} u - How far along the face's right edge, from 0 to 1.
   * @param {number} v - How far along its left edge, from 0 to 1.
   * @returns {number[]} The point's x and y in the drawing.
   */
  const at = (u, v) => [cx + (u - v) * w, 52 + (u + v - 1) * h];
  const nodes = [[0.3, 0.3], [0.62, 0.38], [0.5, 0.7]].map(([u, v]) => at(u, v));

  return (
    <svg width="220" height="180" viewBox="0 0 220 180" fill="none" strokeWidth="0.75" aria-hidden="true">
      {levels.map((y, index) => plate(y, index === levels.length - 1))}
      <path d={`M ${cx - w},${52 + t} L ${cx - w},${118}`} stroke="var(--edge)" strokeDasharray="2 3" />
      <path d={`M ${cx + w},${52 + t} L ${cx + w},${118}`} stroke="var(--edge)" strokeDasharray="2 3" />
      <g stroke="var(--muted)">
        <path d={`M ${nodes[0][0]},${nodes[0][1]} L ${nodes[1][0]},${nodes[1][1]} L ${nodes[2][0]},${nodes[2][1]}`} />
        <path d={`M ${nodes[0][0]},${nodes[0][1]} L ${nodes[2][0]},${nodes[2][1]}`} strokeDasharray="2 2" />
      </g>
      {nodes.map(([x, y], index) => (
        <path
          key={index}
          d={`M ${x},${y - 5} L ${x + 9},${y} L ${x},${y + 5} L ${x - 9},${y} Z`}
          fill="var(--surface)"
          stroke={index === 1 ? 'var(--accent)' : 'var(--foreground)'}
        />
      ))}
    </svg>
  );
}

/**
 * A section of a side panel, with a small heading.
 *
 * @param {object} props - Its props.
 * @param {string} props.title - The heading.
 * @param {import('react').ReactNode} [props.aside] - Something at the heading's right.
 * @param {import('react').ReactNode} props.children - Its content.
 * @returns {import('react').ReactNode} The section.
 */
export function Section({ title, aside, children }) {
  return (
    <section className="space-y-3 border-t border-border px-5 py-5 first:border-t-0">
      <div className="flex items-center justify-between">
        <h3 className="font-mono text-[10.5px] font-medium uppercase tracking-[0.12em] text-subtle">{title}</h3>
        {aside}
      </div>
      {children}
    </section>
  );
}
