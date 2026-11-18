import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { duplicateTasks, listTasks, parseTasks, formatTasks, tidyTasks } from '../lib/tasks.js';
import { shipwise, tempRepo } from './helpers.js';

const USER = 'test-user';

/** @param {string} dir @param {string} rel */
const read = (dir, rel) => fs.readFileSync(path.join(dir, 'shipwise', 'tasks', USER, rel), 'utf8');
/** @param {string} dir @param {string} text */
const writeTasks = (dir, text) => {
  fs.mkdirSync(path.join(dir, 'shipwise', 'tasks', USER), { recursive: true });
  fs.writeFileSync(path.join(dir, 'shipwise', 'tasks', USER, 'tasks.md'), text);
};
/** @param {number} n @param {boolean} done */
const task = (n, done) => `## Task ${n}: T${n}\n${done ? `\nResult: did ${n}.\n` : ''}\n- [${done ? 'x' : ' '}] item`;

test('parses and formats a task list without changing it', () => {
  const text = '# Tasks\n\n<!-- note -->\n\n## Task 2: Two\n\n- [ ] a\n\n## task-1\nResult: done.\n';
  assert.equal(formatTasks(parseTasks(text)), text);
  assert.deepEqual(parseTasks(text).sections.map((s) => [s.number, s.title]), [[2, 'Two'], [1, '']]);
});

test('numbers new tasks after the highest number used anywhere, oldest first', () => {
  const dir = tempRepo();
  writeTasks(dir, `# Tasks\n\n## Task: Newest\n\n- [ ] x\n\n## Task: Middle\n\n${task(7, false)}`);
  fs.mkdirSync(path.join(dir, 'shipwise', 'tasks', USER, 'archive'));
  fs.writeFileSync(path.join(dir, 'shipwise', 'tasks', USER, 'archive', '1-archive.md'), `# Tasks archive 1\n\n${task(9, true)}\n`);
  assert.deepEqual(tidyTasks(dir, USER), { numbered: [10, 11], archived: [] });
  assert.deepEqual(listTasks(dir, USER).map((t) => t.number), [11, 10, 7]);
  assert.match(read(dir, 'tasks.md'), /^## Task 11: Newest$/m);
});

test('archives finished tasks past the newest 3, newest on top; unfinished ones stay', () => {
  const dir = tempRepo();
  writeTasks(dir, `# Tasks\n\n${[task(6, false), task(5, true), task(4, true), task(3, false), task(2, true), task(1, true)].join('\n\n')}\n`);
  assert.deepEqual(tidyTasks(dir, USER), { numbered: [], archived: [2, 1] });
  assert.deepEqual(listTasks(dir, USER).map((t) => t.number), [6, 5, 4, 3]);
  const archive = read(dir, 'archive/1-archive.md');
  assert.ok(archive.startsWith('# Tasks archive 1'));
  assert.ok(archive.indexOf('## Task 2') < archive.indexOf('## Task 1'));
  assert.deepEqual(tidyTasks(dir, USER), { numbered: [], archived: [] });

  writeTasks(dir, `# Tasks\n\n${[task(9, true), task(8, true), task(7, true), task(6, true)].join('\n\n')}\n`);
  tidyTasks(dir, USER);
  const again = read(dir, 'archive/1-archive.md');
  assert.ok(again.indexOf('## Task 6') < again.indexOf('## Task 2'), 'newer archived tasks go on top');
});

test('starts a new archive file when one is full, and reports numbers used twice', () => {
  const dir = tempRepo();
  fs.mkdirSync(path.join(dir, 'shipwise'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'shipwise', 'config.json'), JSON.stringify({ tasks: { keep: 1, archive_size: 2 } }));
  writeTasks(dir, `# Tasks\n\n${[task(4, true), task(3, true), task(2, true), task(1, true)].join('\n\n')}\n`);
  assert.deepEqual(tidyTasks(dir, USER).archived, [3, 2, 1]);
  assert.match(read(dir, 'archive/1-archive.md'), /## Task 2[\s\S]*## Task 1/);
  assert.match(read(dir, 'archive/2-archive.md'), /## Task 3/);

  writeTasks(dir, `# Tasks\n\n${task(2, false)}\n`);
  assert.deepEqual(duplicateTasks(dir, USER).map((d) => d.number), [2]);
});

test('shipwise tasks lists tasks and --tidy reports what moved', () => {
  const dir = tempRepo();
  shipwise(dir, ['init']);
  writeTasks(dir, `# Tasks\n\n## Task: New one\n\n- [ ] x\n\n${[task(4, true), task(3, true), task(2, true), task(1, true)].join('\n\n')}\n`);
  const tidy = shipwise(dir, ['tasks', '--tidy']);
  assert.equal(tidy.status, 0, tidy.stderr);
  assert.match(tidy.stdout, /Numbered: Task 5/);
  assert.match(tidy.stdout, /Archived: Task 2, Task 1/);
  assert.match(shipwise(dir, ['tasks']).stdout, /^· Task 5: New one\n✓ Task 4: T4\n✓ Task 3: T3$/m);
});
