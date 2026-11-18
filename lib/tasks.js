// A person's task list, shipwise/tasks/<user>/tasks.md, and its archive.
//
//   # Tasks
//   <!-- anything before the first task stays at the top -->
//
//   ## Task 5: Rate-limit the login form    ← newest first; "## Task: title" gets the next number
//   - [ ] …
//
//   ## Task 4: Export CSV
//   Result: what was done and why            ← written by /shipwise-retro when the task is done
//
// The task list is the repo's memory: a finished task keeps its Result line and up to three
// decision lines. Past the newest `keep` tasks (default 3), finished tasks move to the top of
// archive/<n>-archive.md (newest first too), and a new archive file starts once one holds
// `archive_size` tasks (default 20). Unfinished tasks always stay in tasks.md. Both numbers can
// be set in shipwise/config.json: {"tasks": {"keep": 3, "archive_size": 20}}.
import fs from 'node:fs';
import path from 'node:path';
import { readConfig } from './config.js';
import { DIR } from './runs.js';

/** `## Task 3: title`, `## Task 3 - title`, `## Task 3`, `## task-3`, or `## Task: title` (not numbered yet). */
const HEADING = /^## task(?:(?:[ \t]+|[ \t]*-[ \t]*)(\d+))?[ \t]*(?:[:\-–—][ \t]*(.*?))?[ \t]*$/i;
const ARCHIVE_FILE = /^(\d+)-archive\.md$/;

/** @typedef {{ number: number | null, title: string, text: string }} Section  text includes the heading line */
/** @typedef {{ preamble: string, sections: Section[] }} TaskList */

/** @param {string} text @returns {TaskList} */
export function parseTasks(text) {
  /** @type {string[]} */
  const pre = [];
  /** @type {Section[]} */
  const sections = [];
  /** @type {string[] | null} */
  let cur = null;
  const close = () => {
    if (!cur) return;
    const m = /** @type {RegExpMatchArray} */ (cur[0].match(HEADING));
    sections.push({ number: m[1] ? Number(m[1]) : null, title: (m[2] ?? '').trim(), text: cur.join('\n').trimEnd() });
  };
  for (const line of text.replace(/\r\n/g, '\n').split('\n')) {
    if (HEADING.test(line)) {
      close();
      cur = [line];
    } else if (cur) cur.push(line);
    else pre.push(line);
  }
  close();
  return { preamble: pre.join('\n').trimEnd(), sections };
}

/** @param {TaskList} list */
export function formatTasks(list) {
  return `${[list.preamble.trimEnd(), ...list.sections.map((s) => s.text.trimEnd())].filter(Boolean).join('\n\n')}\n`;
}

/** The task's `Result:` line, or null while it isn't finished. @param {string} text */
export function sectionResult(text) {
  return text.match(/^Result:[ \t]*(.+)$/m)?.[1].trim() ?? null;
}

/** @param {number} n @param {string} title */
function heading(n, title) {
  return `## Task ${n}${title ? `: ${title}` : ''}`;
}

/** @param {string} root @param {string} user */
export function tasksFile(root, user) {
  return path.join(root, DIR, 'tasks', user, 'tasks.md');
}

/** Archive files, oldest first. @param {string} root @param {string} user */
export function archiveFiles(root, user) {
  const dir = path.join(root, DIR, 'tasks', user, 'archive');
  let names = [];
  try {
    names = fs.readdirSync(dir);
  } catch {
    return [];
  }
  return names
    .map((f) => ({ m: f.match(ARCHIVE_FILE), f }))
    .filter((x) => x.m)
    .map((x) => ({ n: Number(/** @type {RegExpMatchArray} */ (x.m)[1]), file: path.join(dir, x.f) }))
    .sort((a, b) => a.n - b.n);
}

/** @param {string} file */
function readList(file) {
  return parseTasks(fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : '');
}

/** @param {string} file @param {TaskList} list */
function writeList(file, list) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, formatTasks(list));
}

/** Every task in tasks.md and the archive, newest first in each. @param {string} root @param {string} user */
function allSections(root, user) {
  return [tasksFile(root, user), ...archiveFiles(root, user).map((a) => a.file)].flatMap((file) => readList(file).sections.map((s) => ({ ...s, file })));
}

/** Task numbers used more than once across tasks.md and the archive. @param {string} root @param {string} user */
export function duplicateTasks(root, user) {
  /** @type {Map<number, string[]>} */
  const seen = new Map();
  for (const s of allSections(root, user)) if (s.number) seen.set(s.number, [...(seen.get(s.number) ?? []), path.relative(root, s.file)]);
  return [...seen].filter(([, files]) => files.length > 1).map(([number, files]) => ({ number, files })).sort((a, b) => b.number - a.number);
}

/**
 * Number new `## Task` headings (oldest first, after the highest number used anywhere), then
 * move finished tasks past the newest `keep` to the top of the archive.
 * @param {string} root @param {string} user
 * @returns {{ numbered: number[], archived: number[] }}
 */
export function tidyTasks(root, user) {
  const file = tasksFile(root, user);
  if (!fs.existsSync(file)) return { numbered: [], archived: [] };
  const { keep, archive_size } = readConfig(root).tasks;
  const list = readList(file);

  /** @type {number[]} */
  const numbered = [];
  let next = Math.max(0, ...allSections(root, user).map((s) => s.number ?? 0));
  for (const s of [...list.sections].reverse()) {
    if (s.number !== null) continue;
    s.number = ++next;
    const lines = s.text.split('\n');
    lines[0] = heading(s.number, s.title);
    s.text = lines.join('\n');
    numbered.push(s.number);
  }

  const moving = list.sections.slice(keep).filter((s) => sectionResult(s.text) !== null);
  list.sections = list.sections.filter((s) => !moving.includes(s));
  if (moving.length) {
    const files = archiveFiles(root, user);
    const dir = path.join(path.dirname(file), 'archive');
    let cur = files.at(-1) ?? { n: 1, file: path.join(dir, '1-archive.md') };
    let arch = readList(cur.file);
    // the oldest first, so the newest ends up on top
    for (const s of [...moving].reverse()) {
      if (arch.sections.length >= archive_size) {
        writeList(cur.file, arch);
        cur = { n: cur.n + 1, file: path.join(dir, `${cur.n + 1}-archive.md`) };
        arch = readList(cur.file);
      }
      if (!arch.preamble) arch.preamble = `# Tasks archive ${cur.n}\n\nFinished tasks from ../tasks.md, newest first.`;
      arch.sections.unshift(s);
    }
    // the archive first: if writing tasks.md then failed, a task would be in both, never in neither
    writeList(cur.file, arch);
  }
  if (numbered.length || moving.length) writeList(file, list);
  return { numbered, archived: moving.map((s) => /** @type {number} */ (s.number)) };
}

/** The tasks in tasks.md, newest first, with whether each is finished. @param {string} root @param {string} user */
export function listTasks(root, user) {
  return readList(tasksFile(root, user)).sections.map((s) => ({ number: s.number, title: s.title, result: sectionResult(s.text) }));
}
