// Talking to the dashboard server: JSON calls, and one EventSource for live updates.
import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react';

export class ApiError extends Error {
  constructor(message, status) {
    super(message);
    this.status = status;
  }
}

async function call(path, init) {
  const res = await fetch(path, { credentials: 'same-origin', ...init });
  let data = null;
  try {
    data = await res.json();
  } catch {
    /* empty or non-JSON body */
  }
  if (!res.ok) throw new ApiError(data?.error ?? `${res.status} ${res.statusText}`, res.status);
  return data;
}

export const get = (path) => call(path);
export const post = (path, body = {}) =>
  call(path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });

// ── live updates ───────────────────────────────────────────────────────────
// One EventSource for the app. `tick` changes whenever a task or workflow file changes.
const live = { tick: 0, connected: false, lastPaths: [], listeners: new Set() };
const emit = () => live.listeners.forEach((l) => l());

let source = null;
export function connectLive() {
  if (source) return;
  source = new EventSource('/api/events');
  source.addEventListener('hello', () => {
    live.connected = true;
    live.tick++;
    emit();
  });
  source.addEventListener('change', (e) => {
    live.lastPaths = JSON.parse(e.data).paths ?? [];
    live.tick++;
    emit();
  });
  source.onerror = () => {
    live.connected = false;
    emit();
  };
}

const subscribe = (fn) => {
  live.listeners.add(fn);
  return () => live.listeners.delete(fn);
};
export const useTick = () => useSyncExternalStore(subscribe, () => live.tick);
export const useConnected = () => useSyncExternalStore(subscribe, () => live.connected);
export const lastChangedPaths = () => live.lastPaths;

/** Load JSON and reload it whenever files change (unless `live` is false). */
export function useResource(path, { live: follow = true } = {}) {
  const tick = useTick();
  const [state, setState] = useState({ data: null, error: null });
  const seq = useRef(0);
  const load = useCallback(() => {
    if (!path) return;
    const n = ++seq.current;
    get(path).then(
      (data) => n === seq.current && setState({ data, error: null }),
      (error) => n === seq.current && setState((s) => ({ ...s, error })),
    );
  }, [path]);
  useEffect(() => {
    const t = setTimeout(load, 60);
    return () => clearTimeout(t);
  }, [load, follow ? tick : 0]); // eslint-disable-line react-hooks/exhaustive-deps
  return { ...state, reload: load };
}
