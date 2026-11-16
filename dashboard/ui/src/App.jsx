import { useEffect, useState } from 'react';
import { connectLive, useConnected, useResource } from './api.js';
import { Runs } from './Runs.jsx';
import { Setup } from './Setup.jsx';
import { Icon } from './ui.jsx';

/** Hash routes: #/setup[/<workflow>], #/runs[/<user>/task-<N>] */
function parseRoute(hash) {
  const p = hash.replace(/^#\/?/, '').split('/').filter(Boolean).map(decodeURIComponent);
  if (p[0] === 'runs') return { mode: 'runs', user: p[1] ?? null, task: p[2] ?? null };
  return { mode: 'setup', workflow: p[1] ?? 'default' };
}

function useRoute() {
  const [route, setRoute] = useState(() => parseRoute(location.hash));
  useEffect(() => {
    const on = () => setRoute(parseRoute(location.hash));
    window.addEventListener('hashchange', on);
    return () => window.removeEventListener('hashchange', on);
  }, []);
  return route;
}

const THEMES = ['system', 'light', 'dark'];
function useTheme() {
  const [theme, setTheme] = useState(() => {
    try {
      return localStorage.getItem('sgb-theme') ?? 'system';
    } catch {
      return 'system';
    }
  });
  useEffect(() => {
    if (theme === 'system') delete document.documentElement.dataset.theme;
    else document.documentElement.dataset.theme = theme;
    try {
      localStorage.setItem('sgb-theme', theme);
    } catch {
      /* this page only */
    }
  }, [theme]);
  return [theme, () => setTheme(THEMES[(THEMES.indexOf(theme) + 1) % THEMES.length])];
}

export function App() {
  const route = useRoute();
  const [theme, cycleTheme] = useTheme();
  const connected = useConnected();
  const meta = useResource('/api/meta', { live: false });
  const catalog = useResource('/api/catalog');
  const runs = useResource('/api/runs');
  useEffect(connectLive, []);

  const waiting = (runs.data?.runs ?? []).filter((r) => r.waiting_on).length;
  useEffect(() => {
    document.title = `${waiting ? `(${waiting}) ` : ''}sgb · ${meta.data?.repo ?? 'workflows'}`;
  }, [waiting, meta.data]);

  return (
    <div className="app">
      <header className="topbar">
        <a className="brand" href="#/setup">
          <span className="brand-mark" aria-hidden><Icon name="logo" /></span>
          <span className="brand-name">sgb</span>
          {meta.data && <span className="brand-repo">{meta.data.repo}</span>}
        </a>
        <nav className="modes" role="tablist">
          <a role="tab" aria-selected={route.mode === 'setup'} className={route.mode === 'setup' ? 'active' : ''} href={`#/setup/${encodeURIComponent(route.workflow ?? 'default')}`}>Workflow Setup</a>
          <a role="tab" aria-selected={route.mode === 'runs'} className={route.mode === 'runs' ? 'active' : ''} href="#/runs">
            Active Runs {waiting > 0 && <span className="badge" title={`${waiting} waiting on you`}>{waiting}</span>}
          </a>
        </nav>
        <div className="topbar-right">
          <span className={`live-dot ${connected ? 'on' : ''}`} title={connected ? 'Live: watching files' : 'Reconnecting…'} />
          {meta.data && <span className="who">{meta.data.user}</span>}
          <button className="icon-btn" onClick={cycleTheme} title={`Theme: ${theme}`} aria-label={`Theme: ${theme}`}>
            <Icon name={theme === 'dark' ? 'moon' : theme === 'light' ? 'sun' : 'auto'} />
          </button>
        </div>
      </header>
      <main className="main">
        {route.mode === 'setup'
          ? <Setup name={route.workflow} catalog={catalog.data} onPick={(n) => { location.hash = `#/setup/${encodeURIComponent(n)}`; }} />
          : <Runs user={route.user} task={route.task} />}
      </main>
    </div>
  );
}
