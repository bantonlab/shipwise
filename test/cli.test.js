import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { test } from 'node:test';
import { CLI, PKG, cli, tempDir, tempRepo } from './helpers.js';

test('init installs the commands, starter skills and default workflows, and keeps the repo\'s own', () => {
  const root = tempRepo();
  // the repo's own build skill, and its own tailored copy of a starter skill
  for (const name of ['build', 'shp-build']) {
    fs.mkdirSync(path.join(root, '.agents', 'skills', name), { recursive: true });
    fs.writeFileSync(path.join(root, '.agents', 'skills', name, 'SKILL.md'), 'mine');
  }

  const first = cli(root, ['init']);
  assert.equal(first.status, 0, first.out);
  for (const file of ['shipwise/SKILL.md', 'shipwise/run-record.md', 'shipwise-workflows/SKILL.md', 'shipwise/skill-writing.md', 'shipwise-setup/SKILL.md',
    'shp-commit-testing/SKILL.md', 'shp-ui-review/SKILL.md', 'shp-plan/SKILL.md']) {
    assert.ok(fs.existsSync(path.join(root, '.agents', 'skills', file)), file);
  }
  for (const name of ['build', 'shp-build']) {
    assert.equal(fs.readFileSync(path.join(root, '.agents', 'skills', name, 'SKILL.md'), 'utf8'), 'mine', name);
  }
  for (const name of ['build', 'feature', 'review']) {
    assert.ok(fs.existsSync(path.join(root, '.shipwise', 'workflows', `${name}.json`)), name);
  }
  assert.match(fs.readFileSync(path.join(root, '.gitignore'), 'utf8'), /^\/\.shipwise\/runs\/$/m);

  const second = cli(root, ['init']);
  assert.match(second.out, /already set up here; nothing changed/, 'a second init adds nothing');

  const list = cli(root, ['list']);
  assert.match(list.out, /^build$/m);
  assert.equal(cli(root, ['check']).status, 0);
});

test('a teammate gets an empty task list; whoever sets the repo up gets the sample', () => {
  const root = tempRepo();
  cli(root, ['init'], { SHIPWISE_USER: 'alice' });
  const sample = fs.readFileSync(path.join(root, 'tasks', 'alice', 'tasks.md'), 'utf8');
  assert.match(sample, /^## Task 2: .*\n\n- \[ \]\n\n## Task 1: Sample/m, 'an empty next task sits above the numbered sample');

  const bob = cli(root, ['init'], { SHIPWISE_USER: 'Bob Smith' });
  assert.match(bob.out, /Tasks\s+your task list\s+tasks\/bob-smith\/tasks\.md/);
  const list = fs.readFileSync(path.join(root, 'tasks', 'bob-smith', 'tasks.md'), 'utf8');
  assert.match(list, /^# Tasks\n/);
  assert.doesNotMatch(list, /^## Task/m, 'the sample is for whoever sets the repo up');
});

test('the repo\'s CLAUDE.md gets a shipwise section once, and upgrade replaces only that section', () => {
  const root = tempRepo();
  const file = path.join(root, 'CLAUDE.md');
  fs.writeFileSync(file, '# My app\n\nUse pnpm.\n');
  cli(root, ['init']);
  const text = fs.readFileSync(file, 'utf8');
  assert.match(text, /^# My app\n\nUse pnpm\.\n\n<!-- shipwise: start -->\n## Skills and workflows \(shipwise\)/);
  assert.match(text, /follow\n?\s*`\.agents\/skills\/shipwise\/SKILL\.md`/);
  assert.match(text, /This repo's skills are in `\.agents\/skills\/<name>\/SKILL\.md`/);
  assert.match(text, /`tasks\/<name>\/tasks\.md`/);
  assert.match(text, /<!-- shipwise: end -->\n$/);

  // the repo edits its section; init leaves it, upgrade puts it back, around the repo's own text
  fs.writeFileSync(file, text.replace('Anything else', 'Edited. Anything else') + '\nMore of mine.\n');
  cli(root, ['init']);
  assert.match(fs.readFileSync(file, 'utf8'), /Edited\./);
  assert.match(cli(root, ['upgrade']).out, /CLAUDE\.md\s+updated/);
  const upgraded = fs.readFileSync(file, 'utf8');
  assert.doesNotMatch(upgraded, /Edited\./);
  assert.match(upgraded, /^# My app\n[\s\S]*<!-- shipwise: end -->\n\nMore of mine\.\n$/);
  assert.equal(upgraded.match(/shipwise: start/g)?.length, 1);

  // a repo without a CLAUDE.md gets one
  const plain = tempRepo();
  cli(plain, ['init']);
  assert.match(fs.readFileSync(path.join(plain, 'CLAUDE.md'), 'utf8'), /^<!-- shipwise: start -->/);
});

test('init points the instruction file the agent names at shipwise, or each one the repo has', () => {
  const named = tempRepo();
  fs.writeFileSync(path.join(named, 'CLAUDE.md'), '# Mine\n');
  const out = cli(named, ['init', '--instructions', 'AGENTS.md']).out;
  assert.match(out, /AGENTS\.md\s+when to use the shipwise skills/);
  assert.match(fs.readFileSync(path.join(named, 'AGENTS.md'), 'utf8'), /\.agents\/skills\/shipwise-workflows\/SKILL\.md/);
  assert.equal(fs.readFileSync(path.join(named, 'CLAUDE.md'), 'utf8'), '# Mine\n', 'only the file named');

  const both = tempRepo();
  fs.writeFileSync(path.join(both, 'CLAUDE.md'), '# A\n');
  fs.writeFileSync(path.join(both, 'AGENTS.md'), '# B\n');
  cli(both, ['init']);
  for (const file of ['CLAUDE.md', 'AGENTS.md']) {
    assert.match(fs.readFileSync(path.join(both, file), 'utf8'), /<!-- shipwise: start -->/, file);
  }

  assert.match(cli(tempRepo(), ['init', '--instructions', '../x.md']).out, /--instructions takes a Markdown file in the repo/);
});

test('with a CLAUDE.md, each skill is linked into .claude/skills/ for Claude Code; the repo\'s own stay', () => {
  if (process.platform === 'win32') return;
  const root = tempRepo();
  fs.writeFileSync(path.join(root, 'CLAUDE.md'), '# Mine\n');
  fs.mkdirSync(path.join(root, '.claude', 'skills', 'shp-build'), { recursive: true });
  fs.writeFileSync(path.join(root, '.claude', 'skills', 'shp-build', 'SKILL.md'), 'theirs');

  assert.match(cli(root, ['init']).out, /Claude Code\s+\d+ skills linked/);
  const link = path.join(root, '.claude', 'skills', 'shipwise');
  assert.equal(fs.readlinkSync(link), '../../.agents/skills/shipwise', 'relative, so it works in every clone');
  assert.match(fs.readFileSync(path.join(link, 'SKILL.md'), 'utf8'), /^---\nname: shipwise\n/);
  assert.equal(fs.readFileSync(path.join(root, '.claude', 'skills', 'shp-build', 'SKILL.md'), 'utf8'), 'theirs');
  assert.doesNotMatch(cli(root, ['init']).out, /linked/, 'once');

  // a skill imported later is linked too
  const pack = tempDir();
  fs.mkdirSync(path.join(pack, 'audit'));
  fs.writeFileSync(path.join(pack, 'audit', 'SKILL.md'), '---\nname: audit\ndescription: d\n---\n');
  assert.match(cli(root, ['import', pack]).out, /Linked into \.claude\/skills\/ for Claude Code: audit/);

  const agentsOnly = tempRepo();
  cli(agentsOnly, ['init', '--instructions', 'AGENTS.md']);
  assert.ok(!fs.existsSync(path.join(agentsOnly, '.claude')), 'no Claude Code, no .claude/');
});

test('only upgrade replaces shipwise\'s own skills; init says when they differ', () => {
  const root = tempRepo();
  cli(root, ['init']);
  const skill = path.join(root, '.agents', 'skills', 'shipwise', 'SKILL.md');
  fs.writeFileSync(skill, 'older');

  const init = cli(root, ['init']);
  assert.match(init.out, /shipwise here differs from v[\d.]+\. `npx github:bantonlab\/shipwise upgrade` replaces them/);
  assert.equal(fs.readFileSync(skill, 'utf8'), 'older');

  assert.match(cli(root, ['upgrade']).out, /Skills\s+shipwise updated/);
  assert.equal(fs.readFileSync(skill, 'utf8'), fs.readFileSync(path.join(PKG, 'templates', 'SKILL.md'), 'utf8'));
  assert.match(cli(root, ['init']).out, /nothing changed/);
});

test('tasks off: no task folder and no task line in CLAUDE.md; commit off: the folder is gitignored', () => {
  const off = tempRepo();
  fs.mkdirSync(path.join(off, '.shipwise'), { recursive: true });
  fs.writeFileSync(path.join(off, '.shipwise', 'config.json'), '{"tasks": false, "retro": false}');
  assert.equal(cli(off, ['init']).status, 0);
  assert.ok(!fs.existsSync(path.join(off, 'tasks')));
  assert.doesNotMatch(fs.readFileSync(path.join(off, 'CLAUDE.md'), 'utf8'), /tasks\.md/);

  const local = tempRepo();
  fs.mkdirSync(path.join(local, '.shipwise'), { recursive: true });
  fs.writeFileSync(path.join(local, '.shipwise', 'config.json'), '{"tasks": {"commit": false}}');
  cli(local, ['init']);
  assert.match(fs.readFileSync(path.join(local, '.gitignore'), 'utf8'), /^\/tasks\/$/m);
});

test('a repo with its own tasks/ folder gets shp-tasks/ instead', () => {
  const root = tempRepo();
  fs.mkdirSync(path.join(root, 'tasks'));
  fs.writeFileSync(path.join(root, 'tasks', 'theirs.md'), 'x');
  assert.equal(cli(root, ['init'], { SHIPWISE_USER: 'Ada Lovelace' }).status, 0);
  assert.equal(JSON.parse(fs.readFileSync(path.join(root, '.shipwise', 'config.json'), 'utf8')).tasks.dir, 'shp-tasks');
  assert.ok(fs.existsSync(path.join(root, 'shp-tasks', 'ada-lovelace', 'tasks.md')));
  assert.deepEqual(fs.readdirSync(path.join(root, 'tasks')), ['theirs.md']);
});

test('init never re-adds what the repo deleted, until asked to restore or reset it', () => {
  const root = tempRepo();
  const skills = path.join(root, '.agents', 'skills');
  const flows = path.join(root, '.shipwise', 'workflows');
  cli(root, ['init']);
  fs.rmSync(path.join(skills, 'shp-review-data'), { recursive: true });
  fs.rmSync(path.join(flows, 'review.json'));
  fs.writeFileSync(path.join(skills, 'shp-build', 'SKILL.md'), 'tailored');

  assert.match(cli(root, ['init']).out, /nothing changed/);
  assert.ok(!fs.existsSync(path.join(skills, 'shp-review-data')));
  assert.ok(!fs.existsSync(path.join(flows, 'review.json')));

  const restored = cli(root, ['init', '--restore']);
  assert.match(restored.out, /Restored\s+shp-review-data, review/);
  assert.ok(fs.existsSync(path.join(skills, 'shp-review-data', 'SKILL.md')));
  assert.equal(fs.readFileSync(path.join(skills, 'shp-build', 'SKILL.md'), 'utf8'), 'tailored',
    'restore never overwrites');

  assert.equal(cli(root, ['init', '--reset', 'shp-build']).status, 0);
  assert.match(fs.readFileSync(path.join(skills, 'shp-build', 'SKILL.md'), 'utf8'), /^---\nname: shp-build/);
  assert.match(cli(root, ['init', '--reset', 'nope']).out, /--reset takes a starter skill or workflow/);
});

test('run records are kept out of git, and out of images when the repo builds any', () => {
  const root = tempRepo();
  fs.writeFileSync(path.join(root, '.dockerignore'), 'node_modules');
  cli(root, ['init']);
  cli(root, ['init']);

  const runs = path.join(root, '.shipwise', 'runs', 'r1');
  fs.mkdirSync(runs, { recursive: true });
  fs.writeFileSync(path.join(runs, 'run.json'), '{}');
  const status = spawnSync('git', ['status', '--porcelain', '--untracked-files=all'], { cwd: root, encoding: 'utf8' });
  assert.doesNotMatch(status.stdout, /runs/);
  assert.equal(fs.readFileSync(path.join(root, '.dockerignore'), 'utf8'),
    'node_modules\n# shipwise run records\n.shipwise/runs\n', 'added once');

  const plain = tempRepo();
  cli(plain, ['init']);
  assert.ok(!fs.existsSync(path.join(plain, '.dockerignore')), 'no .dockerignore where there was none');
});

test('a repo set up before the install record keeps its deletions', () => {
  const root = tempRepo();
  cli(root, ['init']);
  fs.rmSync(path.join(root, '.shipwise', 'installed.json'));
  fs.rmSync(path.join(root, '.agents', 'skills', 'shp-review-data'), { recursive: true });

  cli(root, ['init']);
  assert.ok(!fs.existsSync(path.join(root, '.agents', 'skills', 'shp-review-data')));
  assert.ok(fs.existsSync(path.join(root, '.shipwise', 'installed.json')));
});

test('a settings file with a typo stops init and runs, and is left as it was', () => {
  const root = tempRepo();
  const file = path.join(root, '.shipwise', 'config.json');
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, '{"tasks": {"dir": "docs/tasks",}}');

  const init = cli(root, ['init']);
  assert.equal(init.status, 1);
  assert.match(init.out, /^shipwise: \.shipwise\/config\.json isn't valid JSON/m);
  assert.doesNotMatch(init.out, /at .*\.js:\d+/, 'one line, no stack trace');
  assert.equal(fs.readFileSync(file, 'utf8'), '{"tasks": {"dir": "docs/tasks",}}');
  assert.ok(!fs.existsSync(path.join(root, 'tasks')));
});

test('check fails on a broken workflow or script', () => {
  const root = tempRepo();
  fs.mkdirSync(path.join(root, '.claude', 'workflows'), { recursive: true });
  fs.writeFileSync(path.join(root, '.claude', 'workflows', 'bad.js'), 'const x = Date.now()');
  fs.mkdirSync(path.join(root, '.shipwise', 'workflows'), { recursive: true });
  fs.writeFileSync(path.join(root, '.shipwise', 'workflows', 'empty.json'), '{"version":2,"nodes":[],"edges":[]}');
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
  assert.ok(fs.existsSync(path.join(root, '.agents', 'skills', 'audit', 'SKILL.md')));
  assert.equal(cli(root, ['import']).status, 1);
});

test('without git, the repo is the nearest folder up with a .git', () => {
  const root = tempRepo();
  const sub = path.join(root, 'src', 'deep');
  fs.mkdirSync(sub, { recursive: true });
  cli(root, ['init']);
  const list = cli(sub, ['list'], { PATH: '/nonexistent' });
  assert.equal(list.status, 0, list.out);
  assert.match(list.out, /^build$/m);
  assert.equal(cli(tempDir(), ['list'], { PATH: '/nonexistent' }).status, 1);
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
  assert.match(first, /✓ Workflows\s+build, feature, review/);
  assert.match(first, /shipwise-setup\/SKILL\.md/, 'the one next step');
  assert.match(first, /shipwise ui: http:\/\/127\.0\.0\.1:\d+\/\?token=/);

  const second = await open();
  assert.doesNotMatch(second, /Setting up|✓/, 'nothing to add the second time');
  assert.match(second, /shipwise ui:/);

  const outside = cli(tempDir(), [], { PATH: '/nonexistent' });
  assert.equal(outside.status, 0);
  assert.match(outside.out, /shipwise init/);
});
