/**
 * A person's task list, shipwise/tasks/<user>/tasks.md, and its archive.
 *
 *   # Tasks
 *   <!-- anything before the first task stays at the top -->
 *
 *   ## Task 5: Rate-limit the login form    ← newest first; "## Task: title" gets the next number
 *   - [ ] …
 *
 *   ## Task 4: Export CSV
 *   Result: what was done and why            ← written by the retro when the task is done
 *   - [x] …
 *   ### Task 4.1: Review                     ← a stage log entry: part of Task 4, not a task
 *
 * The task list is the repo's memory: a finished task keeps its Result line and up to three
 * decision lines. Past the newest `keep` tasks (default 3), finished tasks move to the top of
 * archive/<n>-archive.md (newest first too), and a new archive file starts once one holds
 * `archive_size` tasks (default 20). Unfinished tasks always stay in tasks.md. Both numbers can
 * be set in shipwise/config.json: {"tasks": {"keep": 3, "archive_size": 20}}.
 */
import fs from 'node:fs';
import path from 'node:path';
import { readConfig } from './config.js';
import { DIR } from './runs.js';

/**
 * A task heading: `## Task 3: title`, `## Task 3 - title`, `## Task 3`, `## task-3`, or
 * `## Task: title` (not numbered yet).
 */
const HEADING = /^## task(?:(?:[ \t]+|[ \t]*-[ \t]*)(\d+))?[ \t]*(?:[:\-–—][ \t]*(.*?))?[ \t]*$/i;
const ARCHIVE_FILE = /^(\d+)-archive\.md$/;

/**
 * One task: its `## Task` heading and everything under it.
 *
 * @typedef {object} Section
 * @property {number | null} number - The task number, or null while it isn't numbered yet.
 * @property {string} title - The title from the heading, or '' when it has none.
 * @property {string} text - The whole section, heading line included.
 */

/**
 * A parsed tasks.md or archive file.
 *
 * @typedef {object} TaskList
 * @property {string} preamble - Everything before the first task.
 * @property {Section[]} sections - The tasks, in file order (newest first).
 */

/**
 * An archive file of finished tasks.
 *
 * @typedef {object} ArchiveFile
 * @property {number} n - Its number, from <n>-archive.md.
 * @property {string} file - Its absolute path.
 */

/**
 * A task together with the file it was read from.
 *
 * @typedef {Section & { file: string }} LocatedSection
 */

/**
 * A task number used by more than one task.
 *
 * @typedef {object} DuplicateTask
 * @property {number} number - The task number.
 * @property {string[]} files - Each task's file, relative to the repo root, once per task.
 */

/**
 * What tidyTasks changed.
 *
 * @typedef {object} TidyResult
 * @property {number[]} numbered - The numbers given to new tasks, oldest first.
 * @property {number[]} archived - The tasks moved to the archive, newest first.
 */

/**
 * A task in tasks.md, as listed to the user.
 *
 * @typedef {object} TaskSummary
 * @property {number | null} number - The task number, or null while it isn't numbered yet.
 * @property {string} title - The title from the heading.
 * @property {string | null} result - The Result line, or null while the task isn't finished.
 */

/**
 * A section from its lines, the first of which is a `## Task` heading.
 *
 * @param {string[]} lines - The heading line and the lines under it.
 * @returns {Section} The section.
 */
function toSection(lines) {
  const match = /** @type {RegExpMatchArray} */ (lines[0].match(HEADING));

  return {
    number: match[1] ? Number(match[1]) : null,
    title: (match[2] ?? '').trim(),
    text: lines.join('\n').trimEnd(),
  };
}

/**
 * Splits a task list into its preamble and its `## Task` sections.
 *
 * @param {string} text - The file's content.
 * @returns {TaskList} The parsed list.
 */
export function parseTasks(text) {
  /** @type {string[]} */
  const preamble = [];
  /** @type {Section[]} */
  const sections = [];
  /** @type {string[] | null} */
  let current = null;

  for (const line of text.replace(/\r\n/g, '\n').split('\n')) {
    if (HEADING.test(line)) {
      if (current) sections.push(toSection(current));
      current = [line];
    } else if (current) {
      current.push(line);
    } else {
      preamble.push(line);
    }
  }
  if (current) sections.push(toSection(current));

  return { preamble: preamble.join('\n').trimEnd(), sections };
}

/**
 * A task list as file content: the preamble and each section, separated by blank lines.
 *
 * @param {TaskList} list - The list to format.
 * @returns {string} The content, ending in a newline.
 */
export function formatTasks(list) {
  const sections = list.sections.map((section) => section.text.trimEnd());
  const blocks = [list.preamble.trimEnd(), ...sections];

  return `${blocks.filter(Boolean).join('\n\n')}\n`;
}

/**
 * The task's `Result:` line.
 *
 * @param {string} text - The section's text.
 * @returns {string | null} The result, or null while the task isn't finished.
 */
export function sectionResult(text) {
  return text.match(/^Result:[ \t]*(.+)$/m)?.[1].trim() ?? null;
}

/**
 * A numbered `## Task` heading.
 *
 * @param {number} number - The task number.
 * @param {string} title - The title, or '' for none.
 * @returns {string} The heading line.
 */
function heading(number, title) {
  const suffix = title ? `: ${title}` : '';

  return `## Task ${number}${suffix}`;
}

/**
 * The path of a person's tasks.md.
 *
 * @param {string} root - The repo root.
 * @param {string} user - The person's task folder name.
 * @returns {string} The absolute path.
 */
export function tasksFile(root, user) {
  return path.join(root, DIR, 'tasks', user, 'tasks.md');
}

/**
 * A person's archive files, oldest first.
 *
 * @param {string} root - The repo root.
 * @param {string} user - The person's task folder name.
 * @returns {ArchiveFile[]} The archive files, or none when there's no archive folder.
 */
export function archiveFiles(root, user) {
  const dir = path.join(root, DIR, 'tasks', user, 'archive');
  let names = [];
  try {
    names = fs.readdirSync(dir);
  } catch {
    return [];
  }

  /** @type {ArchiveFile[]} */
  const archives = [];
  for (const name of names) {
    const match = name.match(ARCHIVE_FILE);
    if (match) archives.push({ n: Number(match[1]), file: path.join(dir, name) });
  }

  return archives.sort((a, b) => a.n - b.n);
}

/**
 * Reads and parses a task list file.
 *
 * @param {string} file - The file's path.
 * @returns {TaskList} The parsed list, empty when the file doesn't exist.
 */
function readList(file) {
  return parseTasks(fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : '');
}

/**
 * Writes a task list file, creating its folder.
 *
 * @param {string} file - The file's path.
 * @param {TaskList} list - The list to write.
 */
function writeList(file, list) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, formatTasks(list));
}

/**
 * Every task in tasks.md and the archive, newest first in each.
 *
 * @param {string} root - The repo root.
 * @param {string} user - The person's task folder name.
 * @returns {LocatedSection[]} The tasks, each with its file.
 */
function allSections(root, user) {
  const files = [tasksFile(root, user), ...archiveFiles(root, user).map((archive) => archive.file)];

  return files.flatMap((file) => readList(file).sections.map((section) => ({ ...section, file })));
}

/**
 * Task numbers used more than once across tasks.md and the archive.
 *
 * @param {string} root - The repo root.
 * @param {string} user - The person's task folder name.
 * @returns {DuplicateTask[]} The duplicates, highest number first.
 */
export function duplicateTasks(root, user) {
  /** @type {Map<number, string[]>} */
  const seen = new Map();
  for (const section of allSections(root, user)) {
    if (!section.number) continue;
    const files = seen.get(section.number) ?? [];
    seen.set(section.number, [...files, path.relative(root, section.file)]);
  }

  return [...seen]
    .filter(([, files]) => files.length > 1)
    .map(([number, files]) => ({ number, files }))
    .sort((a, b) => b.number - a.number);
}

/**
 * Numbers new `## Task` headings (oldest first, after the highest number used anywhere), then
 * moves finished tasks past the newest `keep` to the top of the archive.
 *
 * Only finished tasks are archived: an unfinished one is still work in progress, however old,
 * and belongs in tasks.md where it's seen.
 *
 * @param {string} root - The repo root.
 * @param {string} user - The person's task folder name.
 * @returns {TidyResult} What was numbered and what was archived.
 */
export function tidyTasks(root, user) {
  const file = tasksFile(root, user);
  if (!fs.existsSync(file)) return { numbered: [], archived: [] };
  const { keep, archive_size } = readConfig(root).tasks;
  const list = readList(file);

  /** @type {number[]} */
  const numbered = [];
  let next = Math.max(0, ...allSections(root, user).map((section) => section.number ?? 0));
  for (const section of [...list.sections].reverse()) {
    if (section.number !== null) continue;
    next += 1;
    section.number = next;
    const lines = section.text.split('\n');
    lines[0] = heading(section.number, section.title);
    section.text = lines.join('\n');
    numbered.push(section.number);
  }

  const moving = list.sections
    .slice(keep)
    .filter((section) => sectionResult(section.text) !== null);
  list.sections = list.sections.filter((section) => !moving.includes(section));

  if (moving.length) {
    const dir = path.join(path.dirname(file), 'archive');
    let target = archiveFiles(root, user).at(-1) ?? { n: 1, file: path.join(dir, '1-archive.md') };
    let archive = readList(target.file);

    // the oldest first, so the newest ends up on top
    for (const section of [...moving].reverse()) {
      if (archive.sections.length >= archive_size) {
        writeList(target.file, archive);
        target = { n: target.n + 1, file: path.join(dir, `${target.n + 1}-archive.md`) };
        archive = readList(target.file);
      }
      if (!archive.preamble) {
        archive.preamble =
          `# Tasks archive ${target.n}\n\nFinished tasks from ../tasks.md, newest first.`;
      }
      archive.sections.unshift(section);
    }

    // the archive first: if writing tasks.md then failed, a task would be in both, never in neither
    writeList(target.file, archive);
  }

  if (numbered.length || moving.length) writeList(file, list);

  return {
    numbered,
    archived: moving.map((section) => /** @type {number} */ (section.number)),
  };
}

/**
 * The tasks in tasks.md, newest first, with whether each is finished.
 *
 * @param {string} root - The repo root.
 * @param {string} user - The person's task folder name.
 * @returns {TaskSummary[]} One entry per task.
 */
export function listTasks(root, user) {
  return readList(tasksFile(root, user)).sections.map((section) => ({
    number: section.number,
    title: section.title,
    result: sectionResult(section.text),
  }));
}
