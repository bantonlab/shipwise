// Drag-to-resize sidebars. Widths are remembered per sidebar in localStorage.
import { useCallback, useEffect, useRef, useState } from 'react';

/** Sidebar sizes: default, minimum and maximum width in pixels. */
export const SIDEBARS = {
  palette: { def: 210, min: 160, max: 360 },
  inspector: { def: 300, min: 260, max: 560 },
  runList: { def: 250, min: 180, max: 420 },
  runSide: { def: 380, min: 300, max: 640 },
};

/** Never let one sidebar take more than this share of the window, so the diagram keeps room. */
const MAX_SHARE = 0.4;

/** @param {keyof typeof SIDEBARS} name @param {number} w */
function clamp(name, w) {
  const { min, max } = SIDEBARS[name];
  const cap = Math.max(min, Math.min(max, Math.floor(window.innerWidth * MAX_SHARE)));
  return Math.round(Math.min(cap, Math.max(min, w)));
}

/** @param {keyof typeof SIDEBARS} name */
function readWidth(name) {
  try {
    const v = Number(localStorage.getItem(`sgb-width-${name}`));
    return v ? clamp(name, v) : SIDEBARS[name].def;
  } catch {
    return SIDEBARS[name].def;
  }
}

/** @param {keyof typeof SIDEBARS} name @param {number} w */
function saveWidth(name, w) {
  try {
    localStorage.setItem(`sgb-width-${name}`, String(w));
  } catch {
    /* private mode: the width lasts for this page only */
  }
}

/** A sidebar's width, kept within its limits as the window resizes. @param {keyof typeof SIDEBARS} name */
export function useSidebarWidth(name) {
  const [width, setWidth] = useState(() => readWidth(name));
  useEffect(() => {
    const on = () => setWidth((w) => clamp(name, w));
    window.addEventListener('resize', on);
    return () => window.removeEventListener('resize', on);
  }, [name]);
  const set = useCallback((w, persist = true) => {
    const v = clamp(name, w);
    setWidth(v);
    if (persist) saveWidth(name, v);
    return v;
  }, [name]);
  return [width, set];
}

/**
 * The drag handle on a sidebar's inner edge.
 * @param {{ name: keyof typeof SIDEBARS, edge: 'left' | 'right', width: number, onChange: (w: number, persist?: boolean) => number, label: string }} props
 *   edge: which edge of the sidebar the handle sits on (a left sidebar's handle is on its right edge)
 */
export function ResizeHandle({ name, edge, width, onChange, label }) {
  const drag = useRef(null);
  const [active, setActive] = useState(false);
  const { min, max, def } = SIDEBARS[name];

  const onPointerDown = (e) => {
    if (e.button !== 0) return;
    e.preventDefault();
    e.currentTarget.setPointerCapture(e.pointerId);
    drag.current = { x: e.clientX, w: width };
    setActive(true);
    document.body.classList.add('is-resizing');
  };
  const onPointerMove = (e) => {
    if (!drag.current) return;
    const dx = e.clientX - drag.current.x;
    onChange(drag.current.w + (edge === 'right' ? dx : -dx), false);
  };
  const end = (e) => {
    if (!drag.current) return;
    const dx = e.clientX - drag.current.x;
    onChange(drag.current.w + (edge === 'right' ? dx : -dx), true);
    drag.current = null;
    setActive(false);
    document.body.classList.remove('is-resizing');
  };
  const onKeyDown = (e) => {
    const step = e.shiftKey ? 48 : 16;
    const grow = edge === 'right' ? 'ArrowRight' : 'ArrowLeft';
    const shrink = edge === 'right' ? 'ArrowLeft' : 'ArrowRight';
    if (e.key === grow) onChange(width + step);
    else if (e.key === shrink) onChange(width - step);
    else if (e.key === 'Home') onChange(min);
    else if (e.key === 'End') onChange(max);
    else return;
    e.preventDefault();
  };

  return (
    <div
      className={`resize-handle edge-${edge} ${active ? 'active' : ''}`}
      role="separator"
      aria-orientation="vertical"
      aria-label={`Resize ${label}`}
      aria-valuenow={width}
      aria-valuemin={min}
      aria-valuemax={max}
      tabIndex={0}
      title="Drag to resize. Double-click to reset."
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={end}
      onPointerCancel={end}
      onDoubleClick={() => onChange(def)}
      onKeyDown={onKeyDown}
    />
  );
}
