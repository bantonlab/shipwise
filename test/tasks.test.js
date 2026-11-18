/**
 * Tests the task list (lib/tasks.js and `shipwise tasks`): parsing and formatting tasks.md
 * losslessly, numbering new tasks, archiving finished ones and spotting duplicate numbers.
 */
import { readConfig } from '../lib/config.js';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  duplicateTasks,
  listTasks,
  parseTasks,
  formatTasks,
  tidyTasks,
} from '../lib/tasks.js';
import { shipwise, tempRepo } from './helpers.js';

// tempRepo's git user, "Test User", made into a folder name
const USER = 'test-user';

/**
 * The test user's task folder in a repo.
 *
 * @param {string} dir - The repo.
 * @returns {string} The folder path.
 */
function userDir(dir) {
  return path.join(dir, 'shipwise', 'tasks', USER);
}

/**
 * Reads a file from the test user's task folder.
 *
 * @param {string} dir - The repo.
 * @param {string} rel - The file, relative to the task folder.
 * @returns {string} Its contents.
 */
function read(dir, rel) {
  return fs.readFileSync(path.join(userDir(dir), rel), 'utf8');
}

/**
 * Writes the test user's tasks.md, creating the folder first.
 *
 * @param {string} dir - The repo.
 * @param {string} text - The whole tasks.md.
 */
function writeTasks(dir, text) {
  fs.mkdirSync(userDir(dir), { recursive: true });
  fs.writeFileSync(path.join(userDir(dir), 'tasks.md'), text);
}

/**
 * A numbered task section with one checklist item; a finished one also has a Result line.
 *
 * @param {number} n - The task number.
 * @param {boolean} done - Whether the task is finished.
 * @returns {string} The section's markdown.
 */
function task(n, done) {
  const result = done ? `\nResult: did ${n}.\n` : '';
  const box = done ? 'x' : ' ';

  return `## Task ${n}: T${n}\n${result}\n- [${box}] item`;
}

/**
 * A tasks.md holding these sections, in order.
 *
 * @param {string[]} sections - The task sections.
 * @returns {string} The whole file.
 */
function tasksFile(sections) {
  return `# Tasks\n\n${sections.join('\n\n')}\n`;
}

test('parses and formats a task list without changing it', () => {
  const text = '# Tasks\n\n<!-- note -->\n\n'
    + '## Task 2: Two\n\n- [ ] a\n\n'
    + '## task-1\nResult: done.\n';

  assert.equal(formatTasks(parseTasks(text)), text);
  assert.deepEqual(
    parseTasks(text).sections.map((section) => [section.number, section.title]),
    [[2, 'Two'], [1, '']],
  );
});

test('a "### Task N.1" stage log entry stays part of its task, even when archived', () => {
  const log = '### Task 1.1: Review\nFixed a zero check.';
  const dir = tempRepo();
  writeTasks(dir, tasksFile([task(5, true), task(4, true), task(3, true), `${task(1, true)}\n\n${log}`]));

  assert.deepEqual(listTasks(dir, USER).map((entry) => entry.number), [5, 4, 3, 1]);
  assert.deepEqual(tidyTasks(dir, USER), { numbered: [], archived: [1] });
  assert.ok(read(dir, 'archive/1-archive.md').includes(log));
  assert.ok(!read(dir, 'tasks.md').includes('Task 1.1'));
});

test('numbers new tasks after the highest number used anywhere, oldest first', () => {
  const dir = tempRepo();
  writeTasks(dir, `# Tasks\n\n## Task: Newest\n\n- [ ] x\n\n## Task: Middle\n\n${task(7, false)}`);
  // task 9 is only in the archive, so new numbers must start after it
  fs.mkdirSync(path.join(userDir(dir), 'archive'));
  fs.writeFileSync(
    path.join(userDir(dir), 'archive', '1-archive.md'),
    `# Tasks archive 1\n\n${task(9, true)}\n`,
  );

  const tidied = tidyTasks(dir, USER);

  assert.deepEqual(tidied, { numbered: [10, 11], archived: [] });
  assert.deepEqual(listTasks(dir, USER).map((entry) => entry.number), [11, 10, 7]);
  assert.match(read(dir, 'tasks.md'), /^## Task 11: Newest$/m);
});

test('archives finished tasks past the newest 3, newest on top; unfinished ones stay', () => {
  const dir = tempRepo();
  writeTasks(dir, tasksFile([
    task(6, false),
    task(5, true),
    task(4, true),
    task(3, false),
    task(2, true),
    task(1, true),
  ]));

  assert.deepEqual(tidyTasks(dir, USER), { numbered: [], archived: [2, 1] });
  assert.deepEqual(listTasks(dir, USER).map((entry) => entry.number), [6, 5, 4, 3]);
  const archive = read(dir, 'archive/1-archive.md');
  assert.ok(archive.startsWith('# Tasks archive 1'));
  assert.ok(archive.indexOf('## Task 2') < archive.indexOf('## Task 1'));
  assert.deepEqual(tidyTasks(dir, USER), { numbered: [], archived: [] });

  writeTasks(dir, tasksFile([task(9, true), task(8, true), task(7, true), task(6, true)]));
  tidyTasks(dir, USER);
  const again = read(dir, 'archive/1-archive.md');
  assert.ok(
    again.indexOf('## Task 6') < again.indexOf('## Task 2'),
    'newer archived tasks go on top',
  );
});

test('starts a new archive file when one is full, and reports numbers used twice', () => {
  const dir = tempRepo();
  // keep 1 finished task and hold 2 per archive file, so 3 archived tasks need two files
  fs.mkdirSync(path.join(dir, 'shipwise'), { recursive: true });
  fs.writeFileSync(
    path.join(dir, 'shipwise', 'config.json'),
    JSON.stringify({ tasks: { keep: 1, archive_size: 2 } }),
  );
  writeTasks(dir, tasksFile([task(4, true), task(3, true), task(2, true), task(1, true)]));

  assert.deepEqual(tidyTasks(dir, USER).archived, [3, 2, 1]);
  assert.match(read(dir, 'archive/1-archive.md'), /## Task 2[\s\S]*## Task 1/);
  assert.match(read(dir, 'archive/2-archive.md'), /## Task 3/);

  // task 2 is already in the archive, so a new task 2 is a duplicate
  writeTasks(dir, tasksFile([task(2, false)]));
  assert.deepEqual(duplicateTasks(dir, USER).map((duplicate) => duplicate.number), [2]);
});

test('shipwise tasks lists tasks and --tidy reports what moved', () => {
  const dir = tempRepo();
  shipwise(dir, ['init']);
  const unnumbered = '## Task: New one\n\n- [ ] x';
  writeTasks(dir, tasksFile([
    unnumbered,
    task(4, true),
    task(3, true),
    task(2, true),
    task(1, true),
  ]));

  const tidy = shipwise(dir, ['tasks', '--tidy']);

  assert.equal(tidy.status, 0, tidy.stderr);
  assert.match(tidy.stdout, /Numbered: Task 5/);
  assert.match(tidy.stdout, /Archived: Task 2, Task 1/);
  assert.match(
    shipwise(dir, ['tasks']).stdout,
    /^· Task 5: New one\n✓ Task 4: T4\n✓ Task 3: T3$/m,
  );
});

test('config turns the retro off only when it says false, and fills in defaults', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'shipwise-config-'));

  assert.equal(readConfig(dir).retro, true);

  fs.mkdirSync(path.join(dir, 'shipwise'));
  const configFile = path.join(dir, 'shipwise', 'config.json');
  fs.writeFileSync(configFile, '{"retro": "no", "tasks": {"keep": 0}}');
  assert.equal(readConfig(dir).retro, true);
  assert.equal(readConfig(dir).tasks.keep, 3);

  fs.writeFileSync(configFile, '{"retro": false}');
  assert.equal(readConfig(dir).retro, false);
});
