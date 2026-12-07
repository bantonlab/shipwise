/**
 * The page: a slim top bar with the tabs and the theme switch, and the current tab under it.
 * Routes live in the URL's hash (#/workflows/build, #/runs/<id>, #/sessions), so a reload or a
 * shared link opens the same view.
 */
import { Monitor, Moon, Sun } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import { Runs } from './pages/Runs.jsx';
import { Sessions } from './pages/Sessions.jsx';
import { Workflows } from './pages/Workflows.jsx';
import { api, cx } from './lib.js';

const TABS = [
  { id: 'workflows', label: 'Workflows' },
  { id: 'runs', label: 'Runs' },
  { id: 'sessions', label: 'Sessions' },
];

/**
 * The route in the URL's hash.
 *
 * @returns {string[]} Its parts: the tab, then what's open in it.
 */
function readRoute() {
  const parts = window.location.hash.replace(/^#\/?/, '').split('/').filter(Boolean).map(decodeURIComponent);
  return parts.length ? parts : ['workflows'];
}

/**
 * The theme the person chose, kept in the browser.
 *
 * @returns {'light' | 'dark' | 'system'} The choice.
 */
function storedTheme() {
  try {
    const value = localStorage.getItem('shipwise-theme');
    return value === 'light' || value === 'dark' ? value : 'system';
  } catch {
    return 'system';
  }
}

/**
 * Follows the theme choice, and the system's when that's the choice.
 *
 * @returns {{ theme: string, dark: boolean, cycle: () => void }} The choice, whether it's dark,
 *   and a function that moves to the next choice.
 */
function useTheme() {
  const [theme, setTheme] = useState(storedTheme);
  const media = window.matchMedia('(prefers-color-scheme: dark)');
  const [systemDark, setSystemDark] = useState(media.matches);

  useEffect(() => {
    /**
     * Notes a change in the system theme.
     *
     * @param {MediaQueryListEvent} event - The change.
     */
    const onChange = (event) => { setSystemDark(event.matches); };
    media.addEventListener('change', onChange);
    return () => media.removeEventListener('change', onChange);
  }, [media]);

  const dark = theme === 'dark' || (theme === 'system' && systemDark);
  useEffect(() => {
    document.documentElement.classList.toggle('dark', dark);
  }, [dark]);

  /**
   * Moves to the next choice: system, light, dark.
   */
  const cycle = () => {
    const next = theme === 'system' ? 'light' : theme === 'light' ? 'dark' : 'system';
    setTheme(next);
    try {
      if (next === 'system') localStorage.removeItem('shipwise-theme');
      else localStorage.setItem('shipwise-theme', next);
    } catch {
      // the choice lasts until the page closes
    }
  };

  return { theme, dark, cycle };
}

/**
 * shipwise's mark: three steps and the lines between them, drawn in hairlines, the last one
 * lit in the accent.
 *
 * @returns {import('react').ReactNode} The mark.
 */
function Mark() {
  return (
    <svg width="18" height="18" viewBox="0 0 18 18" fill="none" aria-hidden="true">
      <rect x="0.5" y="0.5" width="17" height="17" rx="2" stroke="var(--border-strong)" />
      <path d="M5 5.5 H9 V12.5 H13" stroke="var(--muted)" />
      <rect x="3" y="3.5" width="4" height="4" fill="var(--background)" stroke="var(--foreground)" />
      <rect x="11" y="10.5" width="4" height="4" fill="var(--accent)" stroke="var(--accent)" />
    </svg>
  );
}

/**
 * The page.
 *
 * @returns {import('react').ReactNode} The app.
 */
export function App() {
  const [route, setRoute] = useState(readRoute);
  const [meta, setMeta] = useState(/** @type {any} */ (null));
  const [catalog, setCatalog] = useState(/** @type {any} */ (null));
  const [skills, setSkills] = useState(/** @type {any[]} */ ([]));
  const [failed, setFailed] = useState('');
  const { theme, dark, cycle } = useTheme();

  useEffect(() => {
    /**
     * Follows the hash.
     */
    const onHash = () => { setRoute(readRoute()); };
    window.addEventListener('hashchange', onHash);
    return () => window.removeEventListener('hashchange', onHash);
  }, []);

  useEffect(() => {
    Promise.all([api('meta'), api('catalog'), api('skills')])
      .then(([m, c, s]) => {
        setMeta(m);
        setCatalog(c);
        setSkills(s.skills);
        document.title = `${m.repo} · shipwise`;
      })
      .catch((err) => setFailed(err.message));
  }, []);

  const navigate = useCallback((/** @type {string} */ to) => {
    window.location.replace(`#${to}`);
  }, []);

  const [tab, sub] = route;
  const ThemeIcon = theme === 'system' ? Monitor : theme === 'dark' ? Moon : Sun;

  return (
    <div className="flex h-full flex-col">
      <header className="flex h-11 shrink-0 items-stretch gap-8 border-b border-border bg-background px-4">
        <div className="flex items-center gap-2.5">
          <Mark />
          <span className="text-[13px] font-medium tracking-tight">shipwise</span>
          {meta && <span className="text-[13px] text-subtle">/</span>}
          {meta && <span className="font-mono text-[11.5px] text-muted" title={meta.root}>{meta.repo}</span>}
        </div>
        <nav className="flex items-stretch gap-5">
          {TABS.map((each) => (
            <a
              key={each.id}
              href={`#/${each.id}`}
              className={cx(
                '-mb-px flex items-center border-b text-[12.5px] transition-colors',
                tab === each.id ? 'border-foreground text-foreground' : 'border-transparent text-muted hover:text-foreground',
              )}
            >
              {each.label}
            </a>
          ))}
        </nav>
        <div className="ml-auto flex items-center gap-3">
          {meta?.version && <span className="font-mono text-[10.5px] tracking-[0.06em] text-subtle">v{meta.version}</span>}
          <button
            type="button"
            onClick={cycle}
            title={`Theme: ${theme}. Click to change.`}
            className="grid size-7 place-items-center rounded-md text-muted transition-colors hover:bg-hover hover:text-foreground cursor-pointer"
          >
            <ThemeIcon size={14} />
          </button>
        </div>
      </header>
      <div className="min-h-0 flex-1">
        {failed && <div className="p-10 text-center text-[13px] text-danger">Couldn't reach shipwise: {failed}</div>}
        {catalog && tab === 'workflows' && <Workflows name={sub} catalog={catalog} skills={skills} navigate={navigate} dark={dark} />}
        {catalog && tab === 'runs' && <Runs id={sub} dark={dark} navigate={navigate} />}
        {catalog && tab === 'sessions' && <Sessions available={Boolean(meta?.claudeProject)} />}
      </div>
    </div>
  );
}
