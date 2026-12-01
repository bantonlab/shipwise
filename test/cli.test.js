import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { test } from 'node:test';
import { pinCli, specId } from '../lib/cli.js';
import { CLI, PKG, cli, tempDir, tempRepo } from './helpers.js';

test('init installs the commands, starter skills and default workflows, and keeps the repo\'s own', () => {
  const root = tempRepo();
  // the repo's own build skill, and its own tailored copy of a starter skill
  for (const name of ['build', 'shp-build']) {
    fs.mkdirSync(path.join(root, '.claude', 'skills', name), { recursive: true });
    fs.writeFileSync(path.join(root, '.claude', 'skills', name, 'SKILL.md'), 'mine');
  }

  const first = cli(root, ['init']);
  assert.equal(first.status, 0, first.out);
  for (const file of ['shipwise/SKILL.md', 'shipwise/skill-writing.md', 'shipwise-setup/SKILL.md',
    'shp-commit-testing/SKILL.md', 'shp-ui-review/SKILL.md', 'shp-plan/SKILL.md']) {
    assert.ok(fs.existsSync(path.join(root, '.claude', 'skills', file)), file);
  }
  for (const name of ['build', 'shp-build']) {
    assert.equal(fs.readFileSync(path.join(root, '.claude', 'skills', name, 'SKILL.md'), 'utf8'), 'mine', name);
  }
  for (const name of ['build', 'feature', 'review']) {
    assert.ok(fs.existsSync(path.join(root, '.claude', 'shipwise', 'workflows', `${name}.json`)), name);
  }
  assert.match(fs.readFileSync(path.join(root, '.gitignore'), 'utf8'), /^\/\.claude\/shipwise\/runs\/$/m);

  const second = cli(root, ['init']);
  assert.match(second.out, /already set up here; nothing changed/, 'a second init adds nothing');

  const list = cli(root, ['list']);
  assert.match(list.out, /^build$/m);
  assert.equal(cli(root, ['check']).status, 0);
});

test('/shipwise calls a copy of the CLI on this machine, pinned to the version that set the repo up', () => {
  const sha = 'a'.repeat(40);
  /**
   * A fake npx copy of shipwise, resolved from a spec.
   *
   * @param {string} resolved - What npx's lockfile says it came from.
   * @returns {string} The package folder.
   */
  const npxCopy = (resolved) => {
    const top = tempDir();
    const pkg = path.join(top, 'node_modules', 'shipwise');
    fs.mkdirSync(path.join(pkg, 'bin'), { recursive: true });
    fs.mkdirSync(path.join(pkg, 'node_modules'));
    fs.writeFileSync(path.join(pkg, 'package.json'), JSON.stringify({ version: '0.3.0', files: ['bin'] }));
    fs.writeFileSync(path.join(pkg, 'bin', 'shipwise.js'), '// cli');
    fs.writeFileSync(path.join(top, 'package-lock.json'),
      JSON.stringify({ packages: { 'node_modules/shipwise': { resolved } } }));
    return pkg;
  };

  // from GitHub: copied to ~/.claude/shipwise/<commit>, with only package.json and its files
  const home = tempDir();
  const fromGithub = pinCli(npxCopy(`git+ssh://git@github.com/bantonlab/shipwise.git#${sha}`), '0.3.0', home);
  const copy = path.join(home, '.claude', 'shipwise', sha);
  assert.deepEqual(fromGithub, {
    command: `node "$HOME/.claude/shipwise/${sha}/bin/shipwise.js"`,
    spec: `github:bantonlab/shipwise#${sha}`,
    added: true,
  });
  assert.deepEqual(fs.readdirSync(copy).sort(), ['bin', 'package.json']);
  assert.equal(fs.readFileSync(path.join(copy, 'bin', 'shipwise.js'), 'utf8'), '// cli');
  assert.deepEqual(fs.readdirSync(path.dirname(copy)), [sha], 'no temporary folder left behind');

  // again, or from the copy itself: the same command, and nothing copied
  const again = pinCli(npxCopy(`git+ssh://git@github.com/bantonlab/shipwise.git#${sha}`), '0.3.0', home);
  assert.equal(again.added, false);
  assert.deepEqual(pinCli(copy, '0.3.0', home), { ...fromGithub, added: false });

  const fromNpm = pinCli(npxCopy('https://registry.npmjs.org/shipwise/-/shipwise-0.4.0.tgz'), '0.4.0', home);
  assert.equal(fromNpm.command, 'node "$HOME/.claude/shipwise/0.4.0/bin/shipwise.js"');
  assert.equal(fromNpm.spec, '0.4.0');
  assert.equal(pinCli(npxCopy('file:../shipwise-0.3.0.tgz'), '0.3.0', home).command,
    'npx -y github:bantonlab/shipwise', 'no stable id, so no copy');

  // run from this checkout, setup pins the checkout itself, in every command file that names the CLI
  const root = tempRepo();
  cli(root, ['init']);
  for (const file of ['shipwise/SKILL.md', 'shipwise/retro.md', 'shipwise-setup/SKILL.md']) {
    const text = fs.readFileSync(path.join(root, '.claude', 'skills', file), 'utf8');
    assert.doesNotMatch(text, /\{\{SHIPWISE_CLI\}\}/, file);
    assert.ok(text.includes(`node ${path.join(PKG, 'bin', 'shipwise.js')}`), file);
  }
});

test('a repo stays on the shipwise it records until upgrade, and a missing version is installed', () => {
  const [a, b] = ['a'.repeat(40), 'b'.repeat(40)];
  const home = tempDir();
  /**
   * Runs a copy of this checkout as npx would run it at commit `a`, the latest.
   *
   * @param {string} cwd - Where to run it.
   * @param {string[]} args - Its arguments.
   * @returns {{ status: number | null, out: string, err: string }} How it went.
   */
  const latest = (cwd, args) => {
    const top = tempDir();
    const pkg = path.join(top, 'node_modules', 'shipwise');
    for (const file of ['package.json', 'bin', 'lib', 'templates']) {
      fs.cpSync(path.join(PKG, file), path.join(pkg, file), { recursive: true });
    }
    fs.writeFileSync(path.join(top, 'package-lock.json'), JSON.stringify({
      packages: { 'node_modules/shipwise': { resolved: `git+ssh://git@github.com/bantonlab/shipwise.git#${a}` } },
    }));
    const result = spawnSync(process.execPath, [path.join(pkg, 'bin', 'shipwise.js'), ...args], {
      cwd, encoding: 'utf8', env: { ...process.env, HOME: home, SHIPWISE_ROOT: '', NO_COLOR: '1' },
    });
    return { status: result.status, out: result.stdout, err: result.stderr };
  };
  /**
   * The version the repo records.
   *
   * @param {string} root - The repo.
   * @returns {string} The spec.
   */
  const recorded = (root) => {
    return JSON.parse(fs.readFileSync(path.join(root, '.claude', 'shipwise', 'installed.json'), 'utf8')).shipwise;
  };

  // set up by the latest: it records itself, and /shipwise runs its copy in the home folder
  const root = tempRepo();
  assert.equal(latest(root, ['init']).status, 0);
  assert.equal(recorded(root), `github:bantonlab/shipwise#${a}`);
  assert.ok(fs.readFileSync(path.join(root, '.claude', 'skills', 'shipwise', 'SKILL.md'), 'utf8')
    .includes(`node "$HOME/.claude/shipwise/${a}/bin/shipwise.js"`));

  // a repo on an older version: the latest hands every command to it, and changes nothing
  const older = path.join(home, '.claude', 'shipwise', b);
  fs.mkdirSync(path.join(older, 'bin'), { recursive: true });
  fs.writeFileSync(path.join(older, 'package.json'), '{}');
  fs.writeFileSync(path.join(older, 'bin', 'shipwise.js'), 'console.log(`ran b: ${process.argv.slice(2).join(" ")}`)');
  const installed = path.join(root, '.claude', 'shipwise', 'installed.json');
  fs.writeFileSync(installed, fs.readFileSync(installed, 'utf8').replace(a, b));
  const before = fs.readFileSync(installed, 'utf8');
  assert.equal(latest(root, ['list']).out, 'ran b: list\n');
  const init = latest(root, ['init', '--restore']);
  assert.equal(init.out, 'ran b: init --restore\n');
  assert.match(init.err, /this repo uses shipwise bbbbbbb\. .*upgrade.* \(aaaaaaa\)/, 'a note, for the editor and init');
  assert.equal(latest(root, ['install']).out.trim(), 'shipwise bbbbbbb is installed in ~/.claude/shipwise/' + b + '.');
  assert.equal(fs.readFileSync(installed, 'utf8'), before);

  // upgrade runs in the latest and moves the repo to it
  const upgrade = latest(root, ['upgrade']);
  assert.equal(upgrade.status, 0, upgrade.err);
  assert.match(upgrade.out, /Version\s+this repo uses shipwise aaaaaaa/);
  assert.equal(recorded(root), `github:bantonlab/shipwise#${a}`);

  // a checkout never hands off, so it can be tried on any repo
  fs.writeFileSync(installed, fs.readFileSync(installed, 'utf8').replace(a, b));
  assert.match(cli(root, ['list']).out, /^build$/m);

  assert.equal(specId('github:bantonlab/shipwise#main'), null, 'only a commit pins a version');
  assert.equal(specId('0.4.0'), '0.4.0');
});

test('a teammate gets an empty task list, is pointed to someone else\'s task, and a checkout warns', () => {
  const root = tempRepo();
  const alice = { SHIPWISE_USER: 'alice' };
  const bob = { SHIPWISE_USER: 'bob' };
  const first = cli(root, ['init'], alice);
  assert.ok(fs.existsSync(path.join(root, 'tasks', 'alice', 'tasks.md')), 'the sample for whoever sets it up');
  assert.match(first.out, /Note: this is a shipwise checkout.*\n.*only exists on this machine/);
  assert.doesNotMatch(cli(root, ['init'], alice).out, /Note:/, 'only when it writes the commands');

  const second = cli(root, ['init'], bob);
  assert.match(second.out, /Tasks\s+your task list\s+tasks\/bob\/tasks\.md/);
  assert.equal(fs.readFileSync(path.join(root, 'tasks', 'bob', 'tasks.md'), 'utf8'),
    '# Tasks\n\n<!-- Newest first. Add "## Task: title" at the top, then run /shipwise build in Claude Code. -->\n',
    'an empty list for a teammate: the sample is for whoever sets the repo up');
  fs.rmSync(path.join(root, 'tasks', 'bob'), { recursive: true });

  cli(root, ['tasks'], alice); // numbers alice's sample task: Task 1
  const theirs = cli(root, ['start', 'build', '--task', '1'], bob);
  assert.equal(theirs.status, 1);
  assert.match(theirs.out, /no Task 1 in tasks\/bob\/tasks\.md or its archive\. Task 1 in tasks\/alice\/tasks\.md is someone else's; .*`tasks\/alice\/tasks\.md task 1`/);
  assert.match(cli(root, ['start', 'build', '--task', '9'], bob).out, /no Task 9 in tasks\/bob\/tasks\.md or its archive$/m);

  assert.ok(fs.existsSync(path.join(root, 'tasks', 'bob', 'tasks.md')), 'a first /shipwise starts the list too');
  const own = cli(root, ['start', 'build', '--task', 'Add a footer'], bob);
  assert.equal(own.status, 0, own.out);
  assert.match(fs.readFileSync(path.join(root, 'tasks', 'bob', 'tasks.md'), 'utf8'), /## Task 1: Add a footer/);
});

test('init never re-adds what the repo deleted, until asked to restore or reset it', () => {
  const root = tempRepo();
  const skills = path.join(root, '.claude', 'skills');
  const flows = path.join(root, '.claude', 'shipwise', 'workflows');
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

  const runs = path.join(root, '.claude', 'shipwise', 'runs', 'r1');
  fs.mkdirSync(runs, { recursive: true });
  fs.writeFileSync(path.join(runs, 'run.json'), '{}');
  const status = spawnSync('git', ['status', '--porcelain', '--untracked-files=all'], { cwd: root, encoding: 'utf8' });
  assert.doesNotMatch(status.stdout, /runs/);
  assert.equal(fs.readFileSync(path.join(root, '.dockerignore'), 'utf8'),
    'node_modules\n# shipwise run records\n.claude/shipwise/runs\n', 'added once');

  const plain = tempRepo();
  cli(plain, ['init']);
  assert.ok(!fs.existsSync(path.join(plain, '.dockerignore')), 'no .dockerignore where there was none');
});

test('a repo set up before the install record keeps its deletions', () => {
  const root = tempRepo();
  cli(root, ['init']);
  fs.rmSync(path.join(root, '.claude', 'shipwise', 'installed.json'));
  fs.rmSync(path.join(root, '.claude', 'skills', 'shp-review-data'), { recursive: true });

  cli(root, ['init']);
  assert.ok(!fs.existsSync(path.join(root, '.claude', 'skills', 'shp-review-data')));
  assert.ok(fs.existsSync(path.join(root, '.claude', 'shipwise', 'installed.json')));
});

test('a settings file with a typo stops init and runs, and is left as it was', () => {
  const root = tempRepo();
  const file = path.join(root, '.claude', 'shipwise', 'config.json');
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, '{"tasks": {"dir": "docs/tasks",}}');

  const init = cli(root, ['init']);
  assert.equal(init.status, 1);
  assert.match(init.out, /^shipwise: \.claude\/shipwise\/config\.json isn't valid JSON/m);
  assert.doesNotMatch(init.out, /at .*\.js:\d+/, 'one line, no stack trace');
  assert.equal(fs.readFileSync(file, 'utf8'), '{"tasks": {"dir": "docs/tasks",}}');
  assert.ok(!fs.existsSync(path.join(root, 'tasks')));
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
  assert.match(first, /\/shipwise-setup/, 'the one next step');
  assert.match(first, /shipwise ui: http:\/\/127\.0\.0\.1:\d+\/\?token=/);

  const second = await open();
  assert.doesNotMatch(second, /Setting up|✓/, 'nothing to add the second time');
  assert.match(second, /shipwise ui:/);

  const outside = cli(tempDir(), [], { PATH: '/nonexistent' });
  assert.equal(outside.status, 0);
  assert.match(outside.out, /shipwise init/);
});
