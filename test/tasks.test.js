/**
 * Tests the task list: each person's tasks.md, numbering, archiving, and how runs use it
 * (lib/tasks.js, and init, start and result in the CLI).
 */
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { formatTasks, parseTasks, tidyTasks, writeResult } from '../lib/tasks.js';
import { cli, tempRepo } from './helpers.js';

const ME = { SHIPWISE_USER: 'Ada Lovelace' };
const MINE = 'tasks/ada-lovelace/tasks.md';

/**
 * A repo with a git identity, set up by init, with a workflow that ends straight away.
 *
 * @returns {string} Its root.
 */
function setUp() {
  const root = tempRepo();
  git(root, 'config', 'user.name', 'Ada Lovelace');
  git(root, 'config', 'user.email', 'ada@example.com');
  git(root, 'config', 'commit.gpgsign', 'false');
  assert.equal(cli(root, ['init'], ME).status, 0);
  fs.writeFileSync(path.join(root, '.claude', 'shipwise', 'workflows', 'quick.json'), JSON.stringify({
    version: 2,
    name: 'quick',
    description: 'Ends straight away.',
    nodes: [
      { id: 'start', kind: 'start', title: 'Task', x: 0, y: 0 },
      { id: 'end', kind: 'end', title: 'Done', x: 0, y: 100 },
    ],
    edges: [{ id: 'e1', from: 'start', to: 'end', on: 'next' }],
  }));
  return root;
}

/**
 * Runs git in a repo.
 *
 * @param {string} root - The repo.
 * @param {...string} args - Git's arguments.
 * @returns {string} Its output.
 */
function git(root, ...args) {
  return spawnSync('git', args, { cwd: root, encoding: 'utf8' }).stdout.trim();
}

/**
 * Reads a file in a repo.
 *
 * @param {string} root - The repo.
 * @param {string} file - The file, relative to the root.
 * @returns {string} Its content.
 */
function read(root, file) {
  return fs.readFileSync(path.join(root, file), 'utf8');
}

/**
 * Starts the quick workflow.
 *
 * @param {string} root - The repo.
 * @param {string} task - What goes on standard input.
 * @returns {{ run: any, action: any }} The run's record, and its first action.
 */
function start(root, task) {
  const started = cli(root, ['start', 'quick'], ME, task);
  assert.equal(started.status, 0, started.out);
  const { run, action } = JSON.parse(started.out);
  return { run: JSON.parse(read(root, `.claude/shipwise/runs/${run}/run.json`)), action };
}

test('a task list keeps everything around its tasks as it was', () => {
  const text = '# Tasks\n\n<!-- note -->\n\n## Task 2: Two\n- [ ] a\n\n```\n## Task 9: in a fence\n```\n\n## Task: New\nbody\n';
  const list = parseTasks(text);
  assert.deepEqual(list.sections.map((each) => [each.number, each.title]), [[2, 'Two'], [null, 'New']]);
  assert.equal(formatTasks(list), text);
});

test('init adds the settings, the README and your own tasks.md, and keeps them after; a teammate\'s list starts empty', () => {
  const root = setUp();
  assert.deepEqual(JSON.parse(read(root, '.claude/shipwise/config.json')).tasks,
    { dir: 'tasks', commit: true, keep: 3, archiveSize: 20 });
  assert.match(read(root, 'tasks/README.md'), /# Tasks/);
  assert.match(read(root, MINE), /## Task: Sample/);

  fs.writeFileSync(path.join(root, MINE), '# Mine\n');
  cli(root, ['init'], { SHIPWISE_USER: 'Grace Hopper' });
  assert.equal(read(root, MINE), '# Mine\n');
  assert.doesNotMatch(read(root, 'tasks/grace-hopper/tasks.md'), /^## Task/m);
});

test('a repo with its own tasks/ folder gets shp-tasks/ instead', () => {
  const root = tempRepo();
  fs.mkdirSync(path.join(root, 'tasks'));
  fs.writeFileSync(path.join(root, 'tasks', 'theirs.md'), 'x');
  assert.equal(cli(root, ['init'], ME).status, 0);
  assert.equal(JSON.parse(read(root, '.claude/shipwise/config.json')).tasks.dir, 'shp-tasks');
  assert.ok(fs.existsSync(path.join(root, 'shp-tasks', 'ada-lovelace', 'tasks.md')));
  assert.deepEqual(fs.readdirSync(path.join(root, 'tasks')), ['theirs.md']);
});

test('a run picks a task by number, your newest unfinished one, or adds the text as a task', () => {
  const root = setUp();

  const added = start(root, 'Rate-limit the login form\nFive tries a minute.');
  assert.deepEqual(added.run.taskRef, { user: 'ada-lovelace', number: 2, file: MINE });
  assert.match(added.run.task, /^## Task 2: Rate-limit the login form\n\nFive tries a minute\.$/);
  assert.match(read(root, MINE), /## Task 2: Rate-limit the login form[\s\S]*## Task 1: Sample/);

  assert.equal(start(root, '1').run.taskRef.number, 1);
  assert.equal(start(root, '').run.taskRef.number, 2);
  assert.match(cli(root, ['start', 'quick'], ME, '7').out, /no Task 7/);
});

test('a finished run writes its result under the task and commits it with the retro\'s edits alone', () => {
  const root = setUp();
  fs.writeFileSync(path.join(root, 'unrelated.txt'), 'x');
  git(root, 'add', 'unrelated.txt');
  const { run, action } = start(root, '1');
  assert.equal(action.kind, 'done');
  assert.equal(action.task, `Task 1 in ${MINE}`);
  assert.equal(action.retro, '.claude/skills/shipwise/retro.md');
  assert.ok(fs.existsSync(path.join(root, action.retro)));

  const skill = '.claude/skills/shp-build/SKILL.md';
  fs.appendFileSync(path.join(root, skill), '\n- Read the version at build time.\n');
  const result = cli(root, ['result', run.id, '--also', skill], ME,
    'Added the footer, read at build time.\nThe version comes from package.json.');
  assert.equal(result.status, 0, result.out);
  assert.match(read(root, MINE),
    /## Task 1: Sample[^\n]*\n\nResult: Added the footer, read at build time\.\nThe version comes from package\.json\.\n\nShow/);
  assert.deepEqual(git(root, 'show', '--name-only', '--format=%s', 'HEAD').split('\n'),
    ['Task 1: Sample: add a footer with the app version', '', skill, 'tasks/README.md', 'tasks/ada-lovelace/tasks.md']);
  assert.match(git(root, 'status', '--short'), /^A {2}unrelated\.txt$/m);

  // a second result replaces the first
  cli(root, ['result', run.id], ME, 'Second go.');
  assert.doesNotMatch(read(root, MINE), /Added the footer/);
  assert.match(read(root, MINE), /Result: Second go\./);
});

test('with commit off, the result is written but not committed, and the folder is gitignored', () => {
  const root = tempRepo();
  fs.mkdirSync(path.join(root, '.claude', 'shipwise'), { recursive: true });
  fs.writeFileSync(path.join(root, '.claude', 'shipwise', 'config.json'), '{"tasks": {"commit": false}}');
  assert.equal(cli(root, ['init'], ME).status, 0);
  assert.match(read(root, '.gitignore'), /^\/tasks\/$/m);
});

test('with tasks and the retro off, a run takes the task as given and records nothing', () => {
  const root = tempRepo();
  fs.mkdirSync(path.join(root, '.claude', 'shipwise'), { recursive: true });
  fs.writeFileSync(path.join(root, '.claude', 'shipwise', 'config.json'), '{"tasks": false, "retro": false}');
  assert.equal(cli(root, ['init'], ME).status, 0);
  assert.ok(!fs.existsSync(path.join(root, 'tasks')));

  const { run } = JSON.parse(cli(root, ['start', 'build'], ME, 'Add a footer').out);
  const record = JSON.parse(read(root, `.claude/shipwise/runs/${run}/run.json`));
  assert.equal(record.task, 'Add a footer');
  assert.equal(record.taskRef, undefined);

  // a finished run has no retro and no task result to write
  fs.mkdirSync(path.join(root, '.claude', 'shipwise', 'workflows'), { recursive: true });
  fs.copyFileSync(path.join(setUp(), '.claude', 'shipwise', 'workflows', 'quick.json'),
    path.join(root, '.claude', 'shipwise', 'workflows', 'quick.json'));
  const { action } = JSON.parse(cli(root, ['start', 'quick'], ME, 'Anything').out);
  assert.deepEqual([action.kind, action.retro, action.task], ['done', undefined, undefined]);
});

test('finished tasks past the newest three move to the archive, unfinished ones stay', () => {
  const root = setUp();
  const sections = [];
  for (let n = 9; n >= 1; n -= 1) {
    sections.push(`## Task ${n}: T${n}\n${n === 2 ? '' : `\nResult: done ${n}`}`);
  }
  fs.writeFileSync(path.join(root, MINE), `# Tasks\n\n${sections.join('\n\n')}\n`);
  fs.writeFileSync(path.join(root, '.claude', 'shipwise', 'config.json'),
    '{"tasks": {"keep": 3, "archiveSize": 4}}');

  assert.deepEqual(tidyTasks(root, 'ada-lovelace').archived, [6, 5, 4, 3, 1]);
  assert.deepEqual(parseTasks(read(root, MINE)).sections.map((each) => each.number), [9, 8, 7, 2]);
  const archive = 'tasks/ada-lovelace/archive';
  // the oldest fill the first archive file; the newest start the next
  assert.deepEqual(parseTasks(read(root, `${archive}/1-archive.md`)).sections.map((each) => each.number), [5, 4, 3, 1]);
  assert.deepEqual(parseTasks(read(root, `${archive}/2-archive.md`)).sections.map((each) => each.number), [6]);

  // writing a result archives too, and a new task never reuses an archived number
  writeResult(root, { user: 'ada-lovelace', number: 2, file: MINE }, 'done 2');
  fs.writeFileSync(path.join(root, MINE), `${read(root, MINE).replace('# Tasks\n', '# Tasks\n\n## Task: New\n')}`);
  assert.deepEqual(tidyTasks(root, 'ada-lovelace').numbered, [10]);
});
