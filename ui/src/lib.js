/**
 * The page's helpers: calling the server, and formatting times and sizes.
 */

/**
 * Calls the server's API.
 *
 * @param {string} path - The path after /api/.
 * @param {unknown} [body] - A JSON body, which makes it a POST.
 * @returns {Promise<any>} The parsed answer.
 * @throws {Error} With the server's message when it answers with an error.
 */
export async function api(path, body) {
  const init = body === undefined
    ? {}
    : { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) };
  const res = await fetch(`/api/${path}`, init);
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error ?? `${res.status} ${res.statusText}`);

  return data;
}

/**
 * How long ago a date was, briefly.
 *
 * @param {string | undefined} iso - The date, as an ISO string.
 * @returns {string} "just now", "4m ago", "3h ago", "2d ago", or ''.
 */
export function ago(iso) {
  const time = iso ? Date.parse(iso) : NaN;
  if (Number.isNaN(time)) return '';
  const seconds = Math.max(0, Math.round((Date.now() - time) / 1000));
  if (seconds < 45) return 'just now';
  const minutes = Math.round(seconds / 60);
  if (minutes < 60) return `${minutes}m ago`;
  const hours = Math.round(minutes / 60);
  if (hours < 36) return `${hours}h ago`;

  return `${Math.round(hours / 24)}d ago`;
}

/**
 * The time between two dates, briefly.
 *
 * @param {string | undefined} from - The start.
 * @param {string | undefined} to - The end; now when missing.
 * @returns {string} "42s", "3m", "1h 5m", or ''.
 */
export function between(from, to) {
  const start = from ? Date.parse(from) : NaN;
  const end = to ? Date.parse(to) : Date.now();
  if (Number.isNaN(start)) return '';
  const seconds = Math.max(0, Math.round((end - start) / 1000));
  if (seconds < 60) return `${seconds}s`;
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${minutes}m`;

  return `${Math.floor(minutes / 60)}h ${minutes % 60}m`;
}

/**
 * Quotes a path for a POSIX shell when it needs it.
 *
 * @param {string} text - The path.
 * @returns {string} The path, single-quoted unless it's plainly safe.
 */
export function shellQuote(text) {
  return /^[\w./-]+$/.test(text) ? text : `'${text.replace(/'/g, "'\\''")}'`;
}

/**
 * Joins class names, skipping empty ones.
 *
 * @param {...(string | false | null | undefined)} names - The class names.
 * @returns {string} The class attribute.
 */
export function cx(...names) {
  return names.filter(Boolean).join(' ');
}

/**
 * A message from anything thrown.
 *
 * @param {unknown} err - What was thrown.
 * @returns {string} Its message.
 */
export function messageOf(err) {
  return err instanceof Error ? err.message : String(err);
}
