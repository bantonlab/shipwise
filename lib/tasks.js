/**
 * Each person's task list, <dir>/<user>/tasks.md (dir is "tasks" unless the settings say
 * otherwise), and its archive.
 *
 *   # Tasks
 *   <!-- anything before the first task stays at the top -->
 *
 *   ## Task 5: Rate-limit the login form    ← newest first; "## Task: title" gets the next number
 *   - [ ] …
 *
 *   ## Task 4: Export CSV
 *   Result: what was done and why            ← written when a run on the task ends
 *   - [x] …
 *
 * Past the newest `keep` tasks, finished ones (those with a Result line) move to the top of
 * archive/<n>-archive.md, newest first, and a new archive file starts every `archiveSize`
 * tasks. Unfinished tasks always stay in tasks.md, however old.
 */
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { readConfig } from './config.js';

/**
 * A task heading: `## Task 3: title`, `## Task 3 - title`, `## Task 3`, or `## Task: title`
 * (not numbered yet).
 */
const HEADING = /^## task(?:(?:[ \t]+|[ \t]*-[ \t]*)(\d+))?[ \t]*(?:[:\-–—][ \t]*(.*?))?[ \t]*$/i;
const ARCHIVE_FILE = /^(\d+)-archive\.md$/;

/**
 * One task: its `## Task` heading and everything under it.
 *
 * @typedef {object} Section
 * @property {number | null} number - The task number, or null while it isn't numbered yet.
 * @property {string} title - The title from the heading, or ''.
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
 * A task in tasks.md, as listed.
 *
 * @typedef {object} TaskSummary
 * @property {number | null} number - The task number.
 * @property {string} title - The title.
 * @property {string | null} result - The Result line, or null while it isn't finished.
 */

/**
 * Where a run's task lives.
 *
 * @typedef {object} TaskRef
 * @property {string} user - The person's folder name.
 * @property {number} number - The task number.
 * @property {string} file - Their tasks.md, relative to the repo root.
 */

/**
 * The person's task folder name: SHIPWISE_USER, else git's user.name, made safe for a folder.
 *
 * @param {string} root - The repo root.
 * @returns {string} The name, or "username" when there's nothing usable.
 */
export function userSlug(root) {
  const fromGit = spawnSync('git', ['config', 'user.name'], { cwd: root, encoding: 'utf8' });
  const raw = process.env.SHIPWISE_USER || (fromGit.status === 0 ? fromGit.stdout.trim() : '');
  const slug = raw.toLowerCase().replace(/[^a-z0-9._-]+/g, '-').replace(/^[-.]+|[-.]+$/g, '');

  return slug || 'username';
}

/**
 * The path of a person's tasks.md.
 *
 * @param {string} root - The repo root.
 * @param {string} user - Their folder name.
 * @returns {string} The absolute path.
 */
export function tasksFile(root, user) {
  return path.join(root, readConfig(root).tasks.dir, user, 'tasks.md');
}

/**
 * A section from its lines, the first of which is a `## Task` heading.
 *
 * @param {string[]} lines - The heading and the lines under it.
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
 * Splits a task list into its preamble and its `## Task` sections. Headings inside code
 * fences don't count.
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
  let fenced = false;

  for (const line of text.replace(/\r\n/g, '\n').split('\n')) {
    if (/^\s*(```|~~~)/.test(line)) fenced = !fenced;
    if (!fenced && HEADING.test(line)) {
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
 * A task list as file content.
 *
 * @param {TaskList} list - The list.
 * @returns {string} The content, ending in a newline.
 */
export function formatTasks(list) {
  const blocks = [list.preamble.trimEnd(), ...list.sections.map((section) => section.text.trimEnd())];
  return `${blocks.filter(Boolean).join('\n\n')}\n`;
}

/**
 * A task's `Result:` line.
 *
 * @param {string} text - The section's text.
 * @returns {string | null} The result, or null while the task isn't finished.
 */
export function sectionResult(text) {
  return text.match(/^Result:[ \t]*(.+)$/m)?.[1].trim() ?? null;
}

/**
 * A numbered heading.
 *
 * @param {number} number - The number.
 * @param {string} title - The title, or ''.
 * @returns {string} The heading line.
 */
function heading(number, title) {
  return `## Task ${number}${title ? `: ${title}` : ''}`;
}

/**
 * A person's archive files, oldest first.
 *
 * @param {string} root - The repo root.
 * @param {string} user - Their folder name.
 * @returns {{ n: number, file: string }[]} The files.
 */
function archiveFiles(root, user) {
  const dir = path.join(path.dirname(tasksFile(root, user)), 'archive');
  let names = [];
  try {
    names = fs.readdirSync(dir);
  } catch {
    return [];
  }

  return names
    .map((name) => name.match(ARCHIVE_FILE))
    .filter((match) => match !== null)
    .map((match) => ({ n: Number(match[1]), file: path.join(dir, match[0]) }))
    .sort((a, b) => a.n - b.n);
}

/**
 * Reads a task list file.
 *
 * @param {string} file - Its path.
 * @returns {TaskList} The list, empty when there's no file.
 */
function readList(file) {
  return parseTasks(fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : '');
}

/**
 * Writes a task list file, creating its folder.
 *
 * @param {string} file - Its path.
 * @param {TaskList} list - The list.
 */
function writeList(file, list) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, formatTasks(list));
}

/**
 * Every task in tasks.md and the archive, each with its file.
 *
 * @param {string} root - The repo root.
 * @param {string} user - Their folder name.
 * @returns {(Section & { file: string })[]} The tasks.
 */
function allSections(root, user) {
  const files = [tasksFile(root, user), ...archiveFiles(root, user).map((archive) => archive.file)];
  return files.flatMap((file) => readList(file).sections.map((section) => ({ ...section, file })));
}

/**
 * Other people whose task list (or its archive) has a task with this number. Reads only.
 *
 * @param {string} root - The repo root.
 * @param {string} user - The person asking, left out.
 * @param {number} number - The task number.
 * @returns {string[]} Their tasks.md files, relative to the repo root.
 */
export function othersWithTask(root, user, number) {
  const dir = path.join(root, readConfig(root).tasks.dir);
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir, { withFileTypes: true })
    .filter((entry) => entry.isDirectory() && entry.name !== user)
    .filter((entry) => allSections(root, entry.name).some((section) => section.number === number))
    .map((entry) => path.relative(root, tasksFile(root, entry.name)).split(path.sep).join('/'))
    .sort();
}

/**
 * Task numbers used more than once across tasks.md and the archive.
 *
 * @param {string} root - The repo root.
 * @param {string} user - Their folder name.
 * @returns {number[]} The numbers, highest first.
 */
export function duplicateTasks(root, user) {
  /** @type {Map<number, number>} */
  const seen = new Map();
  for (const section of allSections(root, user)) {
    if (section.number) seen.set(section.number, (seen.get(section.number) ?? 0) + 1);
  }

  return [...seen].filter(([, count]) => count > 1).map(([number]) => number).sort((a, b) => b - a);
}

/**
 * Numbers new `## Task` headings (oldest first, after the highest number used anywhere), then
 * moves finished tasks past the newest `keep` to the top of the archive.
 *
 * @param {string} root - The repo root.
 * @param {string} user - Their folder name.
 * @returns {{ numbered: number[], archived: number[] }} What changed.
 */
export function tidyTasks(root, user) {
  const file = tasksFile(root, user);
  if (!fs.existsSync(file)) return { numbered: [], archived: [] };
  const { keep, archiveSize } = readConfig(root).tasks;
  const list = readList(file);

  /** @type {number[]} */
  const numbered = [];
  let next = Math.max(0, ...allSections(root, user).map((section) => section.number ?? 0));
  for (const section of [...list.sections].reverse()) {
    if (section.number !== null) continue;
    next += 1;
    section.number = next;
    const lines = section.text.split('\n');
    lines[0] = heading(next, section.title);
    section.text = lines.join('\n');
    numbered.push(next);
  }

  const moving = list.sections.slice(keep).filter((section) => sectionResult(section.text) !== null);
  list.sections = list.sections.filter((section) => !moving.includes(section));

  if (moving.length) {
    const dir = path.join(path.dirname(file), 'archive');
    let target = archiveFiles(root, user).at(-1) ?? { n: 1, file: path.join(dir, '1-archive.md') };
    let archive = readList(target.file);

    // the oldest first, so the newest ends up on top
    for (const section of [...moving].reverse()) {
      if (archive.sections.length >= archiveSize) {
        writeList(target.file, archive);
        target = { n: target.n + 1, file: path.join(dir, `${target.n + 1}-archive.md`) };
        archive = readList(target.file);
      }
      if (!archive.preamble) archive.preamble = `# Tasks archive ${target.n}\n\nFinished tasks from ../tasks.md, newest first.`;
      archive.sections.unshift(section);
    }
    // the archive first: if writing tasks.md then failed, a task would be in both, never neither
    writeList(target.file, archive);
  }

  if (numbered.length || moving.length) writeList(file, list);

  return { numbered, archived: moving.map((section) => /** @type {number} */ (section.number)) };
}

/**
 * The tasks in tasks.md, newest first.
 *
 * @param {string} root - The repo root.
 * @param {string} user - Their folder name.
 * @returns {TaskSummary[]} The tasks.
 */
export function listTasks(root, user) {
  return readList(tasksFile(root, user)).sections.map((section) => ({
    number: section.number,
    title: section.title,
    result: sectionResult(section.text),
  }));
}

/**
 * A reference to a task, for a run.
 *
 * @param {string} root - The repo root.
 * @param {string} user - Their folder name.
 * @param {number} number - The task number.
 * @returns {TaskRef} The reference.
 */
function refTo(root, user, number) {
  return { user, number, file: path.relative(root, tasksFile(root, user)).split(path.sep).join('/') };
}

/**
 * Adds a task at the top of a person's tasks.md and numbers it.
 *
 * @param {string} root - The repo root.
 * @param {string} user - Their folder name.
 * @param {string} text - The task: its first line becomes the title, the rest its body.
 * @returns {{ ref: TaskRef, text: string }} Where it is, and its section as written.
 */
export function addTask(root, user, text) {
  const file = tasksFile(root, user);
  const list = readList(file);
  if (!list.preamble) list.preamble = '# Tasks';
  const [first, ...rest] = text.trim().split('\n');
  const title = first.replace(/^#+\s*/, '').trim().slice(0, 100);
  const body = [...(first.trim().length > 100 ? [first.trim()] : []), ...rest].join('\n').trim();
  list.sections.unshift({ number: null, title, text: `## Task: ${title}${body ? `\n\n${body}` : ''}` });
  writeList(file, list);

  // the new task is the newest of those numbered (older unnumbered ones go first)
  const number = /** @type {number} */ (tidyTasks(root, user).numbered.at(-1));
  return { ref: refTo(root, user, number), text: /** @type {string} */ (findTask(root, user, number)?.text) };
}

/**
 * A task by number, in tasks.md or the archive; or, without a number, the newest unfinished
 * one. New tasks are numbered first.
 *
 * @param {string} root - The repo root.
 * @param {string} user - Their folder name.
 * @param {number} [number] - The task number.
 * @returns {{ ref: TaskRef, text: string } | null} The task, or null when there's none.
 */
export function findTask(root, user, number) {
  tidyTasks(root, user);
  const sections = number === undefined
    ? readList(tasksFile(root, user)).sections.filter((section) => sectionResult(section.text) === null)
    : allSections(root, user).filter((section) => section.number === number);
  const section = sections[0];
  if (!section?.number) return null;

  return { ref: refTo(root, user, section.number), text: section.text };
}

/**
 * Writes a task's result under its heading (replacing an earlier one), then tidies, which may
 * archive older finished tasks.
 *
 * @param {string} root - The repo root.
 * @param {TaskRef} ref - The task.
 * @param {string} result - The result: its first line follows "Result:", later lines go under.
 * @returns {{ archived: number[] }} The tasks archived.
 * @throws {Error} When the task isn't in tasks.md.
 */
export function writeResult(root, ref, result) {
  const file = path.join(root, ref.file);
  const list = readList(file);
  const section = list.sections.find((each) => each.number === ref.number);
  if (!section) throw new Error(`Task ${ref.number} isn't in ${ref.file}`);

  const [first, ...more] = result.trim().split('\n');
  const block = [`Result: ${first.replace(/^Result:\s*/i, '').trim()}`, ...more.filter((line) => line.trim())];
  const lines = section.text.split('\n');
  // drop an earlier result: its line and the lines that followed it up to a blank line
  const at = lines.findIndex((line) => /^Result:/.test(line));
  if (at > 0) {
    let end = at + 1;
    while (end < lines.length && lines[end].trim()) end += 1;
    lines.splice(at, end - at);
    while (lines[at - 1] === '' && lines[at] === '') lines.splice(at, 1);
  }
  section.text = [lines[0], '', ...block, '', ...lines.slice(1).join('\n').replace(/^\n+/, '').split('\n')]
    .join('\n').trimEnd();
  writeList(file, list);

  return { archived: tidyTasks(root, ref.user).archived };
}

/**
 * Commits a person's task folder, the task folder's README and any files given, and nothing
 * else that's staged.
 *
 * @param {string} root - The repo root.
 * @param {TaskRef} ref - The task the commit is about.
 * @param {string} message - The commit message.
 * @param {string[]} [also] - Other files to commit with it, relative to the root.
 * @returns {{ ok: boolean, output: string }} Whether it committed, and git's output.
 */
export function commitTasks(root, ref, message, also = []) {
  const folder = path.posix.dirname(ref.file);
  const readme = path.posix.join(path.posix.dirname(folder), 'README.md');
  const paths = [folder, ...(fs.existsSync(path.join(root, readme)) ? [readme] : []), ...also];
  const add = spawnSync('git', ['add', '--', ...paths], { cwd: root, encoding: 'utf8' });
  if (add.status !== 0) return { ok: false, output: `${add.stdout}${add.stderr}`.trim() };
  const commit = spawnSync('git', ['commit', '-m', message, '--', ...paths], { cwd: root, encoding: 'utf8' });

  return { ok: commit.status === 0, output: `${commit.stdout}${commit.stderr}`.trim() };
}
