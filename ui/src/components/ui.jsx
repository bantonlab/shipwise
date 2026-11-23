/**
 * The page's building blocks, in the style of shadcn/ui: quiet surfaces, hairline borders,
 * one accent colour, and room to breathe.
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
    primary: 'bg-accent text-accent-fg hover:opacity-90 shadow-sm border border-transparent',
    secondary: 'bg-panel text-foreground border border-border hover:bg-hover shadow-[var(--shadow)]',
    ghost: 'text-muted hover:text-foreground hover:bg-hover border border-transparent',
    danger: 'text-danger hover:bg-danger-soft border border-transparent',
  };
  const sizes = {
    sm: 'h-7 px-2.5 text-[12.5px] gap-1.5 rounded-md',
    md: 'h-8 px-3 text-[13px] gap-2 rounded-lg',
    icon: 'h-8 w-8 justify-center rounded-lg',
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

const FIELD = 'w-full rounded-lg border border-border bg-background px-3 text-[13px] text-foreground '
  + 'placeholder:text-subtle transition-colors hover:border-border-strong '
  + 'focus:outline-none focus:border-accent focus:ring-3 focus:ring-[var(--ring)]';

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
      <span className="flex items-center justify-between text-[12px] font-medium text-muted">
        {label}
        {aside}
      </span>
      {children}
      {hint && <span className="block text-[12px] leading-snug text-subtle">{hint}</span>}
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
    neutral: 'bg-hover text-muted',
    accent: 'bg-accent-soft text-accent',
    success: 'bg-success-soft text-success',
    warning: 'bg-warning-soft text-warning',
    danger: 'bg-danger-soft text-danger',
  };

  return (
    <span className={cx('inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full px-2 py-0.5 text-[11.5px] font-medium', tones[tone], className)}>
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
    <div className="flex rounded-lg bg-hover p-0.5" role="radiogroup">
      {options.map((option) => (
        <button
          key={option.value}
          type="button"
          role="radio"
          aria-checked={value === option.value}
          title={option.title}
          onClick={() => onChange(option.value)}
          className={cx(
            'flex-1 h-7 rounded-md text-[12.5px] font-medium transition-all cursor-pointer',
            value === option.value ? 'bg-raised text-foreground shadow-[var(--shadow)]' : 'text-muted hover:text-foreground',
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
    <div className={cx('group flex items-center gap-2 rounded-lg border border-border bg-surface pl-3 pr-1 h-8 min-w-0', className)}>
      <code className="flex-1 truncate font-mono text-[12px] text-foreground select-all">{text}</code>
      <button
        type="button"
        onClick={onCopy}
        title={copy && copy !== text ? `Copy: ${copy}` : 'Copy'}
        className="grid size-6 shrink-0 place-items-center rounded-md text-muted hover:bg-hover hover:text-foreground cursor-pointer"
      >
        {copied ? <Check size={13} className="text-success" /> : <Copy size={13} />}
      </button>
    </div>
  );
}

/**
 * A blank state: an icon, a line, and what to do.
 *
 * @param {object} props - Its props.
 * @param {import('react').ReactNode} props.icon - The icon.
 * @param {string} props.title - The line.
 * @param {import('react').ReactNode} [props.children] - What to do.
 * @returns {import('react').ReactNode} The blank state.
 */
export function Empty({ icon, title, children }) {
  return (
    <div className="flex h-full flex-col items-center justify-center gap-3 p-10 text-center">
      <div className="grid size-11 place-items-center rounded-xl border border-border bg-panel text-muted shadow-[var(--shadow)]">{icon}</div>
      <div className="text-[14px] font-medium">{title}</div>
      {children && <div className="max-w-sm text-[13px] leading-relaxed text-muted">{children}</div>}
    </div>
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
        <h3 className="text-[11.5px] font-semibold uppercase tracking-[0.06em] text-subtle">{title}</h3>
        {aside}
      </div>
      {children}
    </section>
  );
}
