/**
 * A right-click menu: a list of actions at the pointer, closed by picking one, clicking
 * elsewhere, scrolling or Escape.
 */
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { cx } from '../lib.js';

/**
 * One line of a menu: an action, a heading over the actions after it, or a divider.
 *
 * @typedef {{ label: string, icon?: any, onSelect: () => void, danger?: boolean, disabled?: boolean, hint?: string }
 *   | { heading: string }
 *   | 'divider'} MenuItem
 */

/**
 * The menu.
 *
 * @param {object} props - Its props.
 * @param {{ x: number, y: number }} props.at - Where it opens, in screen pixels.
 * @param {MenuItem[]} props.items - What it offers.
 * @param {() => void} props.onClose - Called to close it.
 * @returns {import('react').ReactNode} The menu.
 */
export function ContextMenu({ at, items, onClose }) {
  const ref = useRef(/** @type {HTMLDivElement | null} */ (null));
  const [spot, setSpot] = useState(at);

  // keep it on screen: open up or left of the pointer when there's no room below or right
  useLayoutEffect(() => {
    const box = ref.current?.getBoundingClientRect();
    if (!box) return;
    setSpot({
      x: at.x + box.width > window.innerWidth - 8 ? Math.max(8, at.x - box.width) : at.x,
      y: at.y + box.height > window.innerHeight - 8 ? Math.max(8, at.y - box.height) : at.y,
    });
    ref.current?.querySelector(/** @type {'button'} */ ('button:not(:disabled)'))?.focus({ preventScroll: true });
  }, [at]);

  useEffect(() => {
    /**
     * Closes on a press outside the menu.
     *
     * @param {Event} event - The press.
     */
    const onPress = (event) => { if (!ref.current?.contains(/** @type {Node} */ (event.target))) onClose(); };
    /**
     * Closes on Escape, and moves between actions with the arrow keys.
     *
     * @param {KeyboardEvent} event - The key.
     */
    const onKey = (event) => {
      if (event.key === 'Escape') onClose();
      if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return;
      event.preventDefault();
      const buttons = [...(ref.current?.querySelectorAll('button:not(:disabled)') ?? [])];
      const now = buttons.indexOf(/** @type {HTMLButtonElement} */ (document.activeElement));
      const next = (now + (event.key === 'ArrowDown' ? 1 : -1) + buttons.length) % buttons.length;
      /** @type {HTMLElement | undefined} */ (buttons[next])?.focus();
    };
    window.addEventListener('pointerdown', onPress, true);
    window.addEventListener('keydown', onKey);
    window.addEventListener('wheel', onClose, { passive: true });
    window.addEventListener('resize', onClose);
    return () => {
      window.removeEventListener('pointerdown', onPress, true);
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('wheel', onClose);
      window.removeEventListener('resize', onClose);
    };
  }, [onClose]);

  return (
    <div
      ref={ref}
      role="menu"
      onContextMenu={(event) => event.preventDefault()}
      className="fixed z-50 min-w-52 rounded-xl border border-border bg-panel p-1 shadow-[var(--shadow-lg)]"
      style={{ left: spot.x, top: spot.y }}
    >
      {items.map((item, index) => {
        if (item === 'divider') return <div key={index} className="my-1 border-t border-border" />;
        if ('heading' in item) {
          return <div key={index} className="px-2.5 pb-0.5 pt-1.5 font-mono text-[10px] font-medium uppercase tracking-[0.12em] text-subtle">{item.heading}</div>;
        }
        const Icon = item.icon;
        return (
          <button
            key={index}
            type="button"
            role="menuitem"
            disabled={item.disabled}
            title={item.hint}
            onClick={() => { onClose(); item.onSelect(); }}
            className={cx(
              'flex w-full items-center gap-2.5 rounded-lg px-2.5 py-1.5 text-left text-[12.5px] outline-none transition-colors',
              'hover:bg-hover focus-visible:bg-hover disabled:pointer-events-none disabled:opacity-45',
              item.danger ? 'text-danger' : 'text-foreground',
            )}
          >
            {Icon && <Icon size={14} className={item.danger ? '' : 'text-muted'} />}
            {item.label}
          </button>
        );
      })}
    </div>
  );
}
