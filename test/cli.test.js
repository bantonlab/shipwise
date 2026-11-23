import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { test } from 'node:test';
import { CLI, cli, tempDir, tempRepo } from './helpers.js';

test('init installs the commands, starter skills and default workflows, and keeps the repo\'s own', () => {
  const root = tempRepo();
  fs.mkdirSync(path.join(root, '.claude', 'skills', 'build'), { recursive: true });
  fs.writeFileSync(path.join(root, '.claude', 'skills', 'build', 'SKILL.md'), 'mine');

  const first = cli(root, ['init']);
  assert.equal(first.status, 0, first.out);
  for (const file of ['shipwise/SKILL.md', 'shipwise/skill-writing.md', 'shipwise-setup/SKILL.md',
    'commit-testing/SKILL.md', 'ui-review/SKILL.md']) {
    assert.ok(fs.existsSync(path.join(root, '.claude', 'skills', file)), file);
  }
  assert.equal(fs.readFileSync(path.join(root, '.claude', 'skills', 'build', 'SKILL.md'), 'utf8'), 'mine');
  for (const name of ['build', 'feature', 'review']) {
    assert.ok(fs.existsSync(path.join(root, '.claude', 'shipwise', 'workflows', `${name}.json`)), name);
  }
  assert.match(fs.readFileSync(path.join(root, '.gitignore'), 'utf8'), /^\/\.claude\/shipwise\/runs\/$/m);

  const second = cli(root, ['init']);
  assert.doesNotMatch(second.out, /^\+/m, 'a second init adds nothing');

  const list = cli(root, ['list']);
  assert.match(list.out, /^build$/m);
  assert.equal(cli(root, ['check']).status, 0);
});

test('a run is started with a task, fed each result, and reports where it is', () => {
  const root = tempRepo();
  cli(root, ['init']);
  const started = cli(root, ['start', 'build', '--task', 'Add a footer'], { CLAUDE_CODE_SESSION_ID: 'sess-9' });
  assert.equal(started.status, 0, started.out);
  const { run, action } = JSON.parse(started.out);
  assert.equal(action.kind, 'agent');
  assert.equal(action.node, 'implement');

  const next = cli(root, ['next', run, '--node', 'implement', '--agent-id', 'a1'], {}, 'Done.\n```json\n{"summary":"Footer added."}\n```');
  assert.equal(next.status, 0, next.out);
  assert.equal(JSON.parse(next.out).action.node, 'commit');

  assert.match(cli(root, ['status']).out, new RegExp(`${run}\\s+running\\s+at commit`));
  assert.equal(cli(root, ['next', run, '--node', 'implement']).status, 1, 'not its turn');
  assert.match(cli(root, ['stop', run]).out, /stopped/);
});

test('check fails on a broken workflow or script', () => {
  const root = tempRepo();
  fs.mkdirSync(path.join(root, '.claude', 'workflows'), { recursive: true });
  fs.writeFileSync(path.join(root, '.claude', 'workflows', 'bad.js'), 'const x = Date.now()');
  fs.mkdirSync(path.join(root, '.claude', 'shipwise', 'workflows'), { recursive: true });
  fs.writeFileSync(path.join(root, '.claude', 'shipwise', 'workflows', 'empty.json'), '{"version":2,"nodes":[],"edges":[]}');
  const result = cli(root, ['check']);
  assert.equal(result.status, 1);
  assert.match(result.out, /✗ bad\.js/);
  assert.match(result.out, /✗ empty/);
});

test('import copies a folder of skills into the repo', () => {
  const root = tempRepo();
  const pack = tempDir();
  fs.mkdirSync(path.join(pack, 'audit'));
  fs.writeFileSync(path.join(pack, 'audit', 'SKILL.md'), '---\nname: audit\ndescription: d\n---\n');
  const result = cli(root, ['import', pack]);
  assert.equal(result.status, 0, result.out);
  assert.ok(fs.existsSync(path.join(root, '.claude', 'skills', 'audit', 'SKILL.md')));
  assert.equal(cli(root, ['import']).status, 1);
});

test('run from the image, init writes the docker line /shipwise uses, and runs use it', () => {
  const root = tempRepo();
  const image = { SHIPWISE_IN_DOCKER: '1', SHIPWISE_IMAGE: 'example/shipwise:1' };
  const init = cli(root, ['init'], image);
  assert.equal(init.status, 0, init.out);
  const line = fs.readFileSync(path.join(root, '.claude', 'shipwise', 'cli'), 'utf8').trim();
  assert.match(line, /^docker run --rm -i .*-v "\$\(git rev-parse --show-toplevel\):.* example\/shipwise:1$/);

  // the task on standard input, as /shipwise passes it
  const started = cli(root, ['start', 'build'], image, 'Add a footer\n');
  assert.equal(started.status, 0, started.out);
  const { action } = JSON.parse(started.out);
  assert.ok(action.next.startsWith(`${line} next `), 'next uses the repo\'s line');
  assert.match(action.prompt, /Add a footer/);
});

test('without git, the repo is the nearest folder up with a .git', () => {
  const root = tempRepo();
  const sub = path.join(root, 'src', 'deep');
  fs.mkdirSync(sub, { recursive: true });
  cli(root, ['init']);
  const list = cli(sub, ['list'], { PATH: '/nonexistent' });
  assert.equal(list.status, 0, list.out);
  assert.match(list.out, /^build$/m);
  assert.equal(cli(tempDir(), ['list'], { PATH: '/nonexistent', SHIPWISE_IN_DOCKER: '1' }).status, 1);
});

test('shipwise alone sets a repo up the first time and opens the page; outside a repo it shows help', async () => {
  const root = tempRepo();
  /**
   * Runs `shipwise` alone until it prints the page's link, then stops it.
   *
   * @returns {Promise<string>} What it printed.
   */
  const open = () => new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [CLI, '--port', '0', '--no-open'], {
      cwd: root,
      env: { ...process.env, SHIPWISE_ROOT: '' },
    });
    let out = '';
    child.stdout.on('data', (chunk) => {
      out += chunk;
      if (out.includes('shipwise ui: http://127.0.0.1:')) child.kill();
    });
    child.on('exit', () => resolve(out));
    child.on('error', reject);
    setTimeout(() => child.kill(), 10_000);
  });

  const first = await open();
  assert.match(first, /Setting up/);
  assert.match(first, /\+ \.claude\/shipwise\/workflows\/build\.json/);
  assert.match(first, /shipwise ui: http:\/\/127\.0\.0\.1:\d+\/\?token=/);

  const second = await open();
  assert.doesNotMatch(second, /Setting up|^\+/m, 'nothing to add the second time');
  assert.match(second, /shipwise ui:/);

  const outside = cli(tempDir(), [], { PATH: '/nonexistent' });
  assert.equal(outside.status, 0);
  assert.match(outside.out, /shipwise init/);
});
