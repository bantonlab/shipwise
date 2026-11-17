// @ts-check
/**
 * A user's task list: `sgb-orchestrator/tasks/<user>/tasks.md`. Shared by the CLI and the dashboard.
 *
 *   # Tasks
 *   <!-- anything before the first task stays at the top -->
 *
 *   ## Next                                  ← checkboxes here become a new task on the next run
 *   - [ ] ...
 *
 *   ## Task 3: Rate-limit the login form     ← newest first (also "## task-3")
 *   - [ ] ...
 *
 *   ## Task 0: Sample task                   ← the template's sample; Task 0 never runs
 *
 * New tasks go on top, so the file reads newest first. A heading can carry its own number
 * (`## Task 7: …`) or leave it out; unnumbered tasks get the next number after the highest
 * used. A number must be used once across tasks.md and the archive (see duplicateTasks). A task is everything from its
 * `## Task N` heading to the next one. Past the newest `tasks.keep` tasks (config.json, default 3),
 * the oldest move to the top of `archive/<n>-archive.md`, which is newest first too. When an
 * archive file holds `tasks.archive_size` tasks (default 20), the next one starts.
 *
 * Longer specs live in `specs/` (files, or folders for bigger features) and are linked from the task.
 * Run files for a task are in `runs/task-N/` (see paths.js).
 */
import fs from 'node:fs';
import path from 'node:path';
import { DIR, SgbError, insideTasks } from './paths.js';

export const TASKS_FILE = 'tasks.md';
export const ARCHIVE_DIR = 'archive';
const DEFAULTS = { keep: 3, archive_size: 20 };

/**
 * `## Task 3: title`, `## Task 3 - title`, `## Task 3`, `## task-3`, or `## Task: title` /
 * `## Task` (not numbered yet). "task" in any case.
 */
const HEADING = /^## task(?:(?:[ \t]+|[ \t]*-[ \t]*)(\d+))?[ \t]*(?:[:\-–—][ \t]*(.*?))?[ \t]*$/i;
/** `## Next` or `## Next: title`: checkboxes under it become a new task on the next tidy (sgb run). */
const NEXT = /^## next[ \t]*(?::[ \t]*(.*?))?[ \t]*$/i;
const ARCHIVE_FILE = /^(\d+)-archive\.md$/;
const WORKFLOW_LINE = /^workflow:[ \t]*([a-z0-9][a-z0-9-]*)[ \t]*$/im;

/** @typedef {{ number: number | null, title: string, text: string }} Section  text includes the heading line */
/** @typedef {{ title: string, body: string }} Next  the "## Next" section: an optional title and its lines */
/** @typedef {{ preamble: string, next: Next | null, sections: Section[] }} TaskList */
/**
 * @typedef {{ number: number, title: string, text: string, file: string, rel: string, archived: boolean }} FoundTask
 *   file is absolute, rel is relative to the repo root
 */

/** @param {string} text @returns {TaskList} */
export function parseTasks(text) {
  const lines = text.replace(/\r\n/g, '\n').split('\n');
  /** @type {string[]} */
  const pre = [];
  /** @type {Section[]} */
  const sections = [];
  /** @type {Next | null} */
  let next = null;
  /** @type {string[] | null} */
  let cur = null;
  const close = () => {
    if (!cur) return;
    const n = cur[0].match(NEXT);
    if (n) {
      const body = cur.slice(1).join('\n').trim();
      next = { title: (n[1] ?? '').trim() || next?.title || '', body: [next?.body, body].filter(Boolean).join('\n') };
    } else {
      const m = /** @type {RegExpMatchArray} */ (cur[0].match(HEADING));
      sections.push({ number: m[1] ? Number(m[1]) : null, title: (m[2] ?? '').trim(), text: cur.join('\n').trimEnd() });
    }
  };
  for (const line of lines) {
    if (HEADING.test(line) || NEXT.test(line)) {
      close();
      cur = [line];
    } else if (cur) cur.push(line);
    else pre.push(line);
  }
  close();
  return { preamble: pre.join('\n').trimEnd(), next, sections };
}

/** @param {TaskList} list */
export function formatTasks(list) {
  const next = list.next ? [`## Next${list.next.title ? `: ${list.next.title}` : ''}`, list.next.body].filter(Boolean).join('\n\n') : '';
  const parts = [list.preamble.trimEnd(), next, ...list.sections.map((s) => s.text.trimEnd())].filter(Boolean);
  return `${parts.join('\n\n')}\n`;
}

/** @param {number} n @param {string} title */
function heading(n, title) {
  return `## Task ${n}${title ? `: ${title}` : ''}`;
}

/** The user's folder, relative to the repo root. @param {string} user */
export function userRel(user) {
  return path.join(DIR, 'tasks', user);
}

/** @param {string} root @param {string} user */
export function tasksFile(root, user) {
  return path.join(root, userRel(user), TASKS_FILE);
}

/** Archive files, oldest first. @param {string} root @param {string} user @returns {{ n: number, file: string }[]} */
export function archiveFiles(root, user) {
  const dir = path.join(root, userRel(user), ARCHIVE_DIR);
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir)
    .map((f) => ({ m: f.match(ARCHIVE_FILE), f }))
    .filter((x) => x.m)
    .map((x) => ({ n: Number(/** @type {RegExpMatchArray} */ (x.m)[1]), file: path.join(dir, x.f) }))
    .sort((a, b) => a.n - b.n);
}

/** @param {string} file @returns {TaskList} */
function readList(file) {
  return parseTasks(fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : '');
}

/** Write a task list file, checked against the write allowlist. @param {string} root @param {string} file @param {TaskList} list */
function writeList(root, file, list) {
  const abs = insideTasks(root, file);
  fs.mkdirSync(path.dirname(abs), { recursive: true });
  fs.writeFileSync(abs, formatTasks(list));
}

/** `tasks` in config.json, with defaults. @param {string} root */
export function tasksConfig(root) {
  try {
    const c = JSON.parse(fs.readFileSync(path.join(root, DIR, 'config.json'), 'utf8')).tasks ?? {};
    const int = (/** @type {unknown} */ v, /** @type {number} */ d) => (Number.isInteger(v) && /** @type {number} */ (v) >= 1 ? /** @type {number} */ (v) : d);
    return { keep: int(c.keep, DEFAULTS.keep), archive_size: int(c.archive_size, DEFAULTS.archive_size) };
  } catch {
    return { ...DEFAULTS };
  }
}

/** The tasks in tasks.md, newest first (archived ones aren't included). @param {string} root @param {string} user */
export function listTasksFile(root, user) {
  return readList(tasksFile(root, user)).sections;
}

/**
 * Find Task N in tasks.md, else in the archive.
 * @param {string} root @param {string} user @param {number} n @returns {FoundTask | null}
 */
export function findTask(root, user, n) {
  const files = [tasksFile(root, user), ...archiveFiles(root, user).map((a) => a.file).reverse()];
  for (const file of files) {
    if (!fs.existsSync(file)) continue;
    const s = readList(file).sections.find((x) => x.number === n);
    if (s) return { number: n, title: s.title, text: s.text, file, rel: path.relative(root, file), archived: file !== files[0] };
  }
  return null;
}

/** The highest task number used so far, in tasks.md or the archive. @param {string} root @param {string} user */
function maxNumber(root, user) {
  let max = 0;
  for (const file of [tasksFile(root, user), ...archiveFiles(root, user).map((a) => a.file)]) {
    for (const s of readList(file).sections) if (s.number && s.number > max) max = s.number;
  }
  return max;
}

/**
 * Task numbers used more than once across tasks.md and the archive, with where each is.
 * @param {string} root @param {string} user @returns {{ number: number, files: string[] }[]}
 */
export function duplicateTasks(root, user) {
  /** @type {Map<number, string[]>} */
  const seen = new Map();
  for (const file of [tasksFile(root, user), ...archiveFiles(root, user).map((a) => a.file)]) {
    for (const s of readList(file).sections) {
      if (s.number) seen.set(s.number, [...(seen.get(s.number) ?? []), path.relative(root, file)]);
    }
  }
  return [...seen].filter(([, files]) => files.length > 1).map(([number, files]) => ({ number, files })).sort((a, b) => b.number - a.number);
}

/** The task's `Result:` line (what was done and why), written when its run finished. @param {string} text */
export function sectionResult(text) {
  return text.match(/^Result:[ \t]*(.+)$/m)?.[1].trim() ?? null;
}

/** The workflow a task asks for with a `Workflow: <name>` line, else "default". @param {string} text */
export function sectionWorkflow(text) {
  return text.match(WORKFLOW_LINE)?.[1] ?? 'default';
}

/**
 * Add a task at the top of tasks.md, then archive past the newest `tasks.keep`.
 * @param {string} root @param {string} user @param {{ title?: string, workflow?: string }} [opts]
 */
export function addTask(root, user, opts = {}) {
  const title = (opts.title ?? '').replace(/\s+/g, ' ').trim();
  const file = tasksFile(root, user);
  const list = readList(file);
  if (!list.preamble && !list.sections.length) list.preamble = '# Tasks';
  const n = maxNumber(root, user) + 1;
  const body = [heading(n, title), ''];
  if (opts.workflow && opts.workflow !== 'default') body.push(`Workflow: ${opts.workflow}`, '');
  body.push('- [ ] ');
  list.sections.unshift({ number: n, title, text: body.join('\n') });
  writeList(root, file, list);
  const tidied = tidyTasks(root, user);
  return { number: n, rel: path.relative(root, file), archived: tidied.archived };
}

/**
 * Add a checkbox line at the end of Task N's section, wherever it is (tasks.md or the archive).
 * @param {string} root @param {string} user @param {number} n @param {string} line one line, without "- [ ] "
 */
export function addTaskNote(root, user, n, line) {
  const found = findTask(root, user, n);
  if (!found) throw new SgbError(`Task ${n} isn't in ${path.join(userRel(user), TASKS_FILE)} or its archive`, 404);
  const list = readList(found.file);
  const s = /** @type {Section} */ (list.sections.find((x) => x.number === n));
  // a blank checkbox left as a placeholder is replaced rather than followed
  const lines = s.text.split('\n');
  while (lines.length > 1 && /^\s*(- \[ \]\s*)?$/.test(/** @type {string} */ (lines.at(-1)))) lines.pop();
  if (!/^\s*- \[[ xX]\]/.test(/** @type {string} */ (lines.at(-1)))) lines.push('');
  lines.push(`- [ ] ${line}`);
  s.text = lines.join('\n');
  writeList(root, found.file, list);
  return found.rel;
}

/**
 * Turn what's under `## Next` into a new task at the top, number new `## Task` headings, then
 * move every task past the newest `keep` to the top of the archive, oldest last, starting a new
 * archive file when the current one is full.
 * @param {string} root @param {string} user
 * @returns {{ numbered: number[], archived: number[], fromNext: number | null }}
 */
export function tidyTasks(root, user) {
  const file = tasksFile(root, user);
  if (!fs.existsSync(file)) return { numbered: [], archived: [], fromNext: null };
  const { keep, archive_size } = tasksConfig(root);
  const list = readList(file);
  /** @type {Section | null} */
  let fromNext = null;
  // the text of each line under `## Next`, without its bullet or checkbox; a bare `- [ ]` (the
  // template's ready-to-type placeholder) has none, so it never becomes a task on its own
  const items = (list.next?.body ?? '').split('\n').map((l) => l.replace(/^\s*[-*]\s*(\[[ xX]\]\s*)?/, '').trim()).filter(Boolean);
  if (list.next && items.length) {
    // titled by `## Next: title`, else by its first item
    const first = items[0];
    const title = list.next.title || (first.length > 60 ? `${first.slice(0, 57).trimEnd()}…` : first);
    fromNext = { number: null, title, text: `${heading(0, title)}\n\n${list.next.body}` };
    list.sections.unshift(fromNext);
    list.next = { title: '', body: '- [ ]' };
  }
  /** @type {number[]} */
  const numbered = [];
  let next = maxNumber(root, user);
  // oldest (bottom) first, so numbers grow toward the top
  for (const s of [...list.sections].reverse()) {
    if (s.number !== null) continue;
    s.number = ++next;
    const lines = s.text.split('\n');
    lines[0] = heading(s.number, s.title);
    s.text = lines.join('\n');
    numbered.push(s.number);
  }
  const moving = list.sections.splice(keep);
  if (!numbered.length && !moving.length) return { numbered, archived: [], fromNext: null };

  const files = archiveFiles(root, user);
  let cur = files.at(-1) ?? { n: 1, file: path.join(root, userRel(user), ARCHIVE_DIR, '1-archive.md') };
  let arch = readList(cur.file);
  // push the oldest first, so the newest ends up on top
  for (const s of moving.reverse()) {
    if (arch.sections.length >= archive_size) {
      writeList(root, cur.file, arch);
      cur = { n: cur.n + 1, file: path.join(root, userRel(user), ARCHIVE_DIR, `${cur.n + 1}-archive.md`) };
      arch = readList(cur.file);
    }
    if (!arch.preamble) arch.preamble = `# Tasks archive ${cur.n}\n\nOlder tasks from ../${TASKS_FILE}, newest first.`;
    arch.sections.unshift(s);
  }
  // archive first: if writing tasks.md failed, a task would be in both places, never in neither
  if (moving.length) writeList(root, cur.file, arch);
  writeList(root, file, list);
  return { numbered, archived: moving.map((s) => /** @type {number} */ (s.number)), fromNext: fromNext?.number ?? null };
}
