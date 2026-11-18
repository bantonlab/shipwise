import { test } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { shipwise, tempRepo } from './helpers.js';

const read = (/** @type {string} */ dir, /** @type {string} */ rel) => fs.readFileSync(path.join(dir, rel), 'utf8');
const write = (/** @type {string} */ dir, /** @type {string} */ rel, /** @type {string} */ s) => {
  fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true });
  fs.writeFileSync(path.join(dir, rel), s);
};
const commit = (/** @type {string} */ dir) => {
  spawnSync('git', ['add', '-A'], { cwd: dir });
  spawnSync('git', ['commit', '-qm', 'x'], { cwd: dir });
};

test("init puts shipwise's commands, agents and hook in .claude/, and the repo's skills, rubric and settings in shipwise/", () => {
  const dir = tempRepo();
  const r = shipwise(dir, ['init']);
  assert.equal(r.status, 0, r.stderr);
  for (const rel of [
    '.claude/skills/shipwise/SKILL.md', '.claude/skills/shipwise-retro/SKILL.md', '.claude/skills/shipwise-retro/skill-writing.md',
    '.claude/skills/shipwise-setup/SKILL.md',
    '.claude/agents/shipwise-reviewer.md', '.claude/agents/shipwise-tester.md', '.claude/agents/shipwise-scorer.md', '.claude/hooks/shipwise-stop.mjs',
    'shipwise/skills/review-core/SKILL.md', 'shipwise/skills/build/SKILL.md',
    'shipwise/cli', 'shipwise/version.json', 'shipwise/rubric.md', 'shipwise/config.json', 'shipwise/tasks/test-user/tasks.md',
  ]) assert.ok(fs.existsSync(path.join(dir, rel)), rel);
  assert.ok(!fs.existsSync(path.join(dir, '.claude/skills/review-core')), 'the repo-owned skills stay out of .claude/');
  assert.equal(JSON.parse(read(dir, 'shipwise/config.json')).commit, false);
  const version = JSON.parse(read(dir, 'shipwise/version.json'));
  assert.match(version.files['.claude/skills/shipwise/SKILL.md'], /^[0-9a-f]{64}$/);
  assert.ok(!Object.keys(version.files).some((f) => f.startsWith('shipwise/skills/')), 'only shipwise-owned files are tracked for upgrade');
  const settings = JSON.parse(read(dir, '.claude/settings.json'));
  assert.match(settings.hooks.Stop[0].hooks[0].command, /shipwise-stop\.mjs/);
  assert.match(read(dir, 'CLAUDE.md'), /<!-- shipwise:start[\s\S]*<!-- shipwise:end -->/);
  assert.match(read(dir, '.gitignore'), /^shipwise\/local\/$/m);
  assert.match(read(dir, 'shipwise/cli'), /npx -y "github:example\/shipwise#v0.0.0"/);
});

test("init keeps the repo's own files and settings, and a rerun adds nothing twice", () => {
  const dir = tempRepo();
  write(dir, 'shipwise/skills/review-core/SKILL.md', 'mine\n');
  write(dir, 'shipwise/rubric.md', '## spec: Mine\n');
  write(dir, '.claude/skills/review/SKILL.md', 'a vendored gstack skill\n');
  write(dir, '.claude/settings.json', JSON.stringify({ permissions: { allow: ['Bash(npm test)'] }, hooks: { Stop: [{ hooks: [{ type: 'command', command: 'echo hi' }] }] } }));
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
  assert.match(before.stdout, /✗ skills and rubric tailored to this repo \(still generic: .*review-core.*rubric\.md/);
  assert.match(before.stdout, /✓ the Stop hook is installed and registered/);

  // what /shipwise-setup does: fill in the section and the skills
  const claudeMd = path.join(dir, 'CLAUDE.md');
  fs.writeFileSync(claudeMd, fs.readFileSync(claudeMd, 'utf8').replace(/<fill in[^>]*>/g, 'npm test'));
  for (const s of fs.readdirSync(path.join(dir, 'shipwise', 'skills'))) {
    const f = path.join(dir, 'shipwise', 'skills', s, 'SKILL.md');
    fs.writeFileSync(f, fs.readFileSync(f, 'utf8').replace(/^Starting point from shipwise.*\n/m, ''));
  }
  const rubric = path.join(dir, 'shipwise', 'rubric.md');
  fs.writeFileSync(rubric, fs.readFileSync(rubric, 'utf8').replace(/^Starting point from shipwise[\s\S]*?\n\n/m, ''));
  const after = shipwise(dir, ['doctor']);
  assert.doesNotMatch(after.stdout, /✗ (CLAUDE|skills|the|packs)/);
});

/** An installed repo where version.json says an older shipwise wrote different core files. */
function oldInstall() {
  const dir = tempRepo();
  shipwise(dir, ['init']);
  const vfile = path.join(dir, 'shipwise', 'version.json');
  const v = JSON.parse(fs.readFileSync(vfile, 'utf8'));
  // pretend 0.0.1 installed these contents; the reviewer was then edited in the repo
  const old = { '.claude/skills/shipwise/SKILL.md': 'old conductor\n', '.claude/agents/shipwise-reviewer.md': 'old reviewer\n', '.claude/agents/shipwise-retired.md': 'retired\n', '.claude/agents/shipwise-kept.md': 'retired too\n' };
  for (const [rel, s] of Object.entries(old)) {
    write(dir, rel, s);
    v.files[rel] = crypto.createHash('sha256').update(s).digest('hex');
  }
  write(dir, '.claude/agents/shipwise-reviewer.md', 'old reviewer\n- one line this repo added\n');
  write(dir, '.claude/agents/shipwise-kept.md', 'retired too, but edited\n');
  v.version = '0.0.1';
  fs.writeFileSync(vfile, JSON.stringify(v));
  // the repo filled in its CLAUDE.md lines and has its own skills and vendored ones
  const claudeMd = path.join(dir, 'CLAUDE.md');
  fs.writeFileSync(claudeMd, fs.readFileSync(claudeMd, 'utf8').replace(/- Test command: <fill in[^>]*>/, '- Test command: npm test\n  (fast suite: npm run test:unit)'));
  write(dir, 'shipwise/skills/review-core/SKILL.md', 'tailored\n');
  write(dir, '.claude/skills/review/SKILL.md', 'vendored gstack\n');
  commit(dir);
  return dir;
}

test("upgrade replaces shipwise's unedited files, keeps edited ones for merging, and touches nothing else", () => {
  const dir = oldInstall();
  const r = shipwise(dir, ['upgrade', '--here']);
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /shipwise 0\.0\.1 → /);
  assert.match(r.stdout, /↑ \.claude\/skills\/shipwise\/SKILL\.md/);
  assert.match(read(dir, '.claude/skills/shipwise/SKILL.md'), /^---\nname: shipwise/);

  assert.match(r.stdout, /! \.claude\/agents\/shipwise-reviewer\.md: edited in this repo, kept/);
  assert.match(read(dir, '.claude/agents/shipwise-reviewer.md'), /one line this repo added/);
  assert.match(read(dir, 'shipwise/local/upgrade/.claude/agents/shipwise-reviewer.md'), /^---\nname: shipwise-reviewer/);

  assert.match(r.stdout, /- \.claude\/agents\/shipwise-retired\.md/);
  assert.ok(!fs.existsSync(path.join(dir, '.claude/agents/shipwise-retired.md')));
  assert.match(r.stdout, /\? \.claude\/agents\/shipwise-kept\.md/);
  assert.ok(fs.existsSync(path.join(dir, '.claude/agents/shipwise-kept.md')));

  assert.equal(read(dir, 'shipwise/skills/review-core/SKILL.md'), 'tailored\n');
  assert.equal(read(dir, '.claude/skills/review/SKILL.md'), 'vendored gstack\n');
  assert.match(read(dir, 'CLAUDE.md'), /- Test command: npm test\n {2}\(fast suite: npm run test:unit\)/);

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
  const r = shipwise(dir, ['upgrade', '--here', '--force']);
  assert.equal(r.status, 0, r.stderr);
  assert.match(read(dir, '.claude/agents/shipwise-reviewer.md'), /^---\nname: shipwise-reviewer/);
  assert.match(read(dir, 'CLAUDE.md'), /- Test command: npm test/);
});
