/**
 * Tests installing shipwise into a repo: `shipwise init` (what goes where, and keeping the
 * repo's own files), `shipwise doctor`, and `shipwise upgrade` (replacing unedited files,
 * keeping edited ones).
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { shipwise, tempRepo } from './helpers.js';

/**
 * Reads a file in a repo.
 *
 * @param {string} dir - The repo.
 * @param {string} rel - The file, relative to the repo.
 * @returns {string} Its contents.
 */
function read(dir, rel) {
  return fs.readFileSync(path.join(dir, rel), 'utf8');
}

/**
 * Writes a file in a repo, creating its folder first.
 *
 * @param {string} dir - The repo.
 * @param {string} rel - The file, relative to the repo.
 * @param {string} content - What to write.
 */
function write(dir, rel, content) {
  fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true });
  fs.writeFileSync(path.join(dir, rel), content);
}

/**
 * Commits everything in a repo, since init and upgrade refuse a dirty working tree.
 *
 * @param {string} dir - The repo.
 */
function commit(dir) {
  spawnSync('git', ['add', '-A'], { cwd: dir });
  spawnSync('git', ['commit', '-qm', 'x'], { cwd: dir });
}

/**
 * Replaces every match of a pattern in a file.
 *
 * @param {string} file - The file to change.
 * @param {RegExp} pattern - What to replace.
 * @param {string} replacement - What to put in its place.
 */
function replaceInFile(file, pattern, replacement) {
  fs.writeFileSync(file, fs.readFileSync(file, 'utf8').replace(pattern, replacement));
}

test("init puts shipwise's commands, agents and hook in .claude/, and the repo's skills, rubric and settings in shipwise/", () => {
  const dir = tempRepo();

  const result = shipwise(dir, ['init']);

  assert.equal(result.status, 0, result.stderr);
  const expected = [
    '.claude/skills/shipwise/SKILL.md',
    '.claude/skills/shipwise/checkpoint.md',
    '.claude/skills/shipwise/retro.md',
    '.claude/skills/shipwise/skill-writing.md',
    '.claude/skills/shipwise-setup/SKILL.md',
    '.claude/agents/shipwise-reviewer.md',
    '.claude/agents/shipwise-tester.md',
    '.claude/agents/shipwise-scorer.md',
    '.claude/hooks/shipwise-stop.mjs',
    'shipwise/skills/review-core/SKILL.md',
    'shipwise/skills/build/SKILL.md',
    'shipwise/cli',
    'shipwise/version.json',
    'shipwise/rubric.md',
    'shipwise/config.json',
    'shipwise/tasks/test-user/tasks.md',
  ];
  for (const rel of expected) {
    assert.ok(fs.existsSync(path.join(dir, rel)), rel);
  }
  assert.ok(
    !fs.existsSync(path.join(dir, '.claude/skills/review-core')),
    'the repo-owned skills stay out of .claude/',
  );
  assert.equal(JSON.parse(read(dir, 'shipwise/config.json')).commit, false);
  assert.equal(JSON.parse(read(dir, 'shipwise/config.json')).retro, true);

  const version = JSON.parse(read(dir, 'shipwise/version.json'));
  assert.match(version.files['.claude/skills/shipwise/SKILL.md'], /^[0-9a-f]{64}$/);
  assert.ok(
    !Object.keys(version.files).some((file) => file.startsWith('shipwise/skills/')),
    'only shipwise-owned files are tracked for upgrade',
  );

  const settings = JSON.parse(read(dir, '.claude/settings.json'));
  assert.match(settings.hooks.Stop[0].hooks[0].command, /shipwise-stop\.mjs/);
  assert.match(read(dir, 'CLAUDE.md'), /<!-- shipwise:start[\s\S]*<!-- shipwise:end -->/);
  assert.match(read(dir, '.gitignore'), /^shipwise\/local\/$/m);
  assert.match(read(dir, 'shipwise/cli'), /npx -y "github:example\/shipwise#v0.0.0"/);
});

test("init keeps the repo's own files and settings, and a rerun adds nothing twice", () => {
  const dir = tempRepo();
  const ownSettings = {
    permissions: { allow: ['Bash(npm test)'] },
    hooks: { Stop: [{ hooks: [{ type: 'command', command: 'echo hi' }] }] },
  };
  write(dir, 'shipwise/skills/review-core/SKILL.md', 'mine\n');
  write(dir, 'shipwise/rubric.md', '## spec: Mine\n');
  write(dir, '.claude/skills/review/SKILL.md', 'a vendored gstack skill\n');
  write(dir, '.claude/settings.json', JSON.stringify(ownSettings));
  write(dir, 'CLAUDE.md', '# Rules\n- Be nice.');
  commit(dir);

  assert.equal(shipwise(dir, ['init']).status, 0);

  assert.equal(read(dir, 'shipwise/skills/review-core/SKILL.md'), 'mine\n');
  assert.equal(read(dir, 'shipwise/rubric.md'), '## spec: Mine\n');
  assert.equal(read(dir, '.claude/skills/review/SKILL.md'), 'a vendored gstack skill\n');
  const settings = JSON.parse(read(dir, '.claude/settings.json'));
  assert.deepEqual(settings.permissions, { allow: ['Bash(npm test)'] });
  assert.equal(settings.hooks.Stop.length, 2);
  assert.match(read(dir, 'CLAUDE.md'), /^# Rules\n- Be nice\.\n\n<!-- shipwise:start/);

  const again = shipwise(dir, ['init', '--force']);

  assert.equal(again.status, 0, again.stderr);
  assert.match(again.stdout, /already installed/);
  assert.equal(JSON.parse(read(dir, '.claude/settings.json')).hooks.Stop.length, 2);
  assert.equal(read(dir, 'CLAUDE.md').split('<!-- shipwise:start').length, 2);
});

test('init refuses a dirty working tree and an invalid settings.json', () => {
  const dir = tempRepo();
  fs.writeFileSync(path.join(dir, 'wip.txt'), 'x');

  const dirty = shipwise(dir, ['init']);

  assert.equal(dirty.status, 1);
  assert.match(dirty.stderr, /uncommitted changes/);

  write(dir, '.claude/settings.json', '{ not json');
  const bad = shipwise(dir, ['init', '--force']);

  assert.equal(bad.status, 1);
  assert.match(bad.stderr, /settings\.json isn't valid JSON/);
  assert.equal(read(dir, '.claude/settings.json'), '{ not json');
});

test('doctor passes only once the setup skill has tailored the skills and the rubric', () => {
  const dir = tempRepo();
  shipwise(dir, ['init']);

  const before = shipwise(dir, ['doctor']);

  assert.equal(before.status, 1);
  assert.match(before.stdout, /✗ CLAUDE\.md's ## shipwise section is filled in/);
  assert.match(
    before.stdout,
    /✗ skills and rubric tailored to this repo \(still generic: .*review-core.*rubric\.md/,
  );
  assert.match(before.stdout, /✓ the Stop hook is installed and registered/);

  // what /shipwise-setup does: fill in the section, and drop the "Starting point" notes that
  // mark the skills and the rubric as still generic
  replaceInFile(path.join(dir, 'CLAUDE.md'), /<fill in[^>]*>/g, 'npm test');
  const skillsDir = path.join(dir, 'shipwise', 'skills');
  for (const name of fs.readdirSync(skillsDir)) {
    replaceInFile(path.join(skillsDir, name, 'SKILL.md'), /^Starting point from shipwise.*\n/m, '');
  }
  replaceInFile(
    path.join(dir, 'shipwise', 'rubric.md'),
    /^Starting point from shipwise[\s\S]*?\n\n/m,
    '',
  );
  const after = shipwise(dir, ['doctor']);

  assert.doesNotMatch(after.stdout, /✗ (CLAUDE|skills|the|packs)/);
});

/**
 * An installed repo where version.json says an older shipwise wrote different core files.
 *
 * Some of those files are unedited (upgrade should replace them), some were edited in the
 * repo (upgrade should keep them), and three are retired (two unedited, one edited). One
 * retired file is the only file in its folder, as /shipwise-retro was in earlier versions.
 *
 * @returns {string} The repo's folder, with everything committed.
 */
function oldInstall() {
  const dir = tempRepo();
  shipwise(dir, ['init']);
  const versionFile = path.join(dir, 'shipwise', 'version.json');
  const version = JSON.parse(fs.readFileSync(versionFile, 'utf8'));

  // pretend 0.0.1 installed these contents; the reviewer was then edited in the repo
  const oldFiles = {
    '.claude/skills/shipwise/SKILL.md': 'old conductor\n',
    '.claude/agents/shipwise-reviewer.md': 'old reviewer\n',
    '.claude/agents/shipwise-retired.md': 'retired\n',
    '.claude/agents/shipwise-kept.md': 'retired too\n',
    '.claude/skills/shipwise-retro/SKILL.md': 'old retro command\n',
  };
  for (const [rel, content] of Object.entries(oldFiles)) {
    write(dir, rel, content);
    version.files[rel] = crypto.createHash('sha256').update(content).digest('hex');
  }
  write(dir, '.claude/agents/shipwise-reviewer.md', 'old reviewer\n- one line this repo added\n');
  write(dir, '.claude/agents/shipwise-kept.md', 'retired too, but edited\n');
  version.version = '0.0.1';
  fs.writeFileSync(versionFile, JSON.stringify(version));

  // the repo filled in its CLAUDE.md lines and has its own skills and vendored ones
  replaceInFile(
    path.join(dir, 'CLAUDE.md'),
    /- Test command: <fill in[^>]*>/,
    '- Test command: npm test\n  (fast suite: npm run test:unit)',
  );
  write(dir, 'shipwise/skills/review-core/SKILL.md', 'tailored\n');
  write(dir, '.claude/skills/review/SKILL.md', 'vendored gstack\n');
  commit(dir);

  return dir;
}

test("upgrade replaces shipwise's unedited files, keeps edited ones for merging, and touches nothing else", () => {
  const dir = oldInstall();

  const result = shipwise(dir, ['upgrade', '--here']);

  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /shipwise 0\.0\.1 → /);
  assert.match(result.stdout, /↑ \.claude\/skills\/shipwise\/SKILL\.md/);
  assert.match(read(dir, '.claude/skills/shipwise/SKILL.md'), /^---\nname: shipwise/);

  assert.match(
    result.stdout,
    /! \.claude\/agents\/shipwise-reviewer\.md: edited in this repo, kept/,
  );
  assert.match(read(dir, '.claude/agents/shipwise-reviewer.md'), /one line this repo added/);
  assert.match(
    read(dir, 'shipwise/local/upgrade/.claude/agents/shipwise-reviewer.md'),
    /^---\nname: shipwise-reviewer/,
  );

  assert.match(result.stdout, /- \.claude\/agents\/shipwise-retired\.md/);
  assert.ok(!fs.existsSync(path.join(dir, '.claude/agents/shipwise-retired.md')));
  assert.match(result.stdout, /\? \.claude\/agents\/shipwise-kept\.md/);
  assert.ok(fs.existsSync(path.join(dir, '.claude/agents/shipwise-kept.md')));

  // a retired command goes with its folder; the skills folder itself stays
  assert.ok(!fs.existsSync(path.join(dir, '.claude/skills/shipwise-retro')));
  assert.ok(fs.existsSync(path.join(dir, '.claude/skills/shipwise')));

  assert.equal(read(dir, 'shipwise/skills/review-core/SKILL.md'), 'tailored\n');
  assert.equal(read(dir, '.claude/skills/review/SKILL.md'), 'vendored gstack\n');
  assert.match(
    read(dir, 'CLAUDE.md'),
    /- Test command: npm test\n {2}\(fast suite: npm run test:unit\)/,
  );

  // a second upgrade has nothing to replace, and still keeps the edited reviewer
  commit(dir);
  const again = shipwise(dir, ['upgrade', '--here']);

  assert.match(again.stdout, /already up to date|! \.claude\/agents\/shipwise-reviewer\.md/);
  assert.doesNotMatch(again.stdout, /↑/);
});

test('upgrade --force replaces edited files too, and upgrade refuses a dirty tree', () => {
  const dir = oldInstall();
  fs.writeFileSync(path.join(dir, 'wip.txt'), 'x');

  assert.match(shipwise(dir, ['upgrade', '--here']).stderr, /uncommitted changes/);

  fs.rmSync(path.join(dir, 'wip.txt'));
  const result = shipwise(dir, ['upgrade', '--here', '--force']);

  assert.equal(result.status, 0, result.stderr);
  assert.match(read(dir, '.claude/agents/shipwise-reviewer.md'), /^---\nname: shipwise-reviewer/);
  assert.match(read(dir, 'CLAUDE.md'), /- Test command: npm test/);
});
