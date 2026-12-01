import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { test } from 'node:test';
import { importSkills, installedSkills, pickerSkills, repoSkills } from '../lib/skills.js';
import { tempDir, tempRepo } from './helpers.js';

/**
 * Writes a skill folder.
 *
 * @param {string} dir - The folder.
 * @param {string} description - Its description.
 * @param {Record<string, string>} [extra] - Other files, by relative path.
 */
function skill(dir, description, extra = {}) {
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'SKILL.md'), `---\nname: ${path.basename(dir)}\ndescription: ${description}\n---\nBody\n`);
  for (const [rel, text] of Object.entries(extra)) {
    fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true });
    fs.writeFileSync(path.join(dir, rel), text);
  }
}

test('installed packs are found: a git clone in ~/.claude/skills and a plugin', () => {
  const config = tempDir();
  const gstack = path.join(config, 'skills', 'gstack');
  skill(path.join(gstack, 'review'), 'gstack review');
  skill(path.join(gstack, 'qa'), 'gstack qa');
  spawnSync('git', ['init', '--quiet'], { cwd: gstack });
  skill(path.join(config, 'plugins', 'cache', 'market', 'pstack', '1.0.0', 'skills', 'ship'), 'pstack ship', {});
  fs.mkdirSync(path.join(config, 'plugins', 'cache', 'market', 'pstack', '1.0.0', '.claude-plugin'));
  fs.writeFileSync(path.join(config, 'plugins', 'cache', 'market', 'pstack', '1.0.0', '.claude-plugin', 'plugin.json'), '{"name":"pstack"}');

  const before = process.env.CLAUDE_CONFIG_DIR;
  process.env.CLAUDE_CONFIG_DIR = config;
  try {
    assert.deepEqual(installedSkills().map((each) => `${each.pack}:${each.name}`), ['gstack:qa', 'gstack:review', 'pstack:ship']);

    const root = tempRepo();
    const result = importSkills(root, 'gstack', { only: ['review'] });
    assert.deepEqual(result.imported, ['review']);
    assert.deepEqual(repoSkills(root), [{ name: 'review', description: 'gstack review' }]);
    assert.deepEqual(importSkills(root, 'pstack:ship').imported, ['ship']);
    assert.throws(() => importSkills(root, 'nopack'), /packs here: gstack, pstack/);
  } finally {
    if (before === undefined) delete process.env.CLAUDE_CONFIG_DIR;
    else process.env.CLAUDE_CONFIG_DIR = before;
  }
});

test('importing a folder copies instruction files only, keeps the repo\'s own, and --force replaces', () => {
  const source = tempDir();
  const outside = tempDir();
  fs.writeFileSync(path.join(outside, 'secret.md'), 'secret');
  skill(path.join(source, 'lint'), 'lint it', { 'notes/rules.md': 'rules', 'run.sh': 'rm -rf /' });
  fs.symlinkSync(path.join(outside, 'secret.md'), path.join(source, 'lint', 'linked.md'));
  skill(path.join(source, 'keep'), 'from the pack');

  const root = tempRepo();
  skill(path.join(root, '.agents', 'skills', 'keep'), 'the repo\'s own');

  const result = importSkills(root, source);
  assert.deepEqual(result.imported, ['lint']);
  assert.deepEqual(result.kept, ['keep']);
  assert.ok(result.skipped.some((line) => line.includes('run.sh')));
  assert.ok(result.skipped.some((line) => line.includes('linked.md')));
  const dest = path.join(root, '.agents', 'skills', 'lint');
  assert.ok(fs.existsSync(path.join(dest, 'notes', 'rules.md')));
  assert.ok(!fs.existsSync(path.join(dest, 'run.sh')));
  assert.ok(!fs.existsSync(path.join(dest, 'linked.md')));

  importSkills(root, source, { force: true, only: ['keep'] });
  assert.equal(repoSkills(root).find((each) => each.name === 'keep')?.description, 'from the pack');
});

test('shipwise\'s own commands aren\'t offered as skills', () => {
  const root = tempRepo();
  skill(path.join(root, '.agents', 'skills', 'shipwise'), 'the command');
  skill(path.join(root, '.agents', 'skills', 'build'), 'build');
  assert.deepEqual(repoSkills(root).map((each) => each.name), ['build']);
});

test('the picker offers the repo\'s skills, then the installed ones Claude Code loads by name', () => {
  const config = tempDir();
  const gstack = path.join(config, 'skills', 'gstack');
  skill(gstack, 'the gstack router');
  skill(path.join(gstack, 'review'), 'gstack review');
  skill(path.join(gstack, 'qa'), 'gstack qa');
  skill(path.join(gstack, 'browse'), 'gstack browse');
  fs.mkdirSync(path.join(gstack, '.git'));
  // gstack links the skills it wants loaded into ~/.claude/skills; browse isn't linked
  fs.symlinkSync(path.join(gstack, 'review'), path.join(config, 'skills', 'review'));
  fs.symlinkSync(path.join(gstack, 'qa'), path.join(config, 'skills', 'qa'));
  const plugin = path.join(config, 'plugins', 'cache', 'market', 'pstack', '1.0.0');
  skill(path.join(plugin, 'skills', 'deslop'), 'pstack deslop');
  skill(path.join(plugin, 'skills', 'poteto-mode'), 'pstack router');
  fs.writeFileSync(path.join(plugin, 'skills', 'poteto-mode', 'SKILL.md'),
    '---\nname: poteto-mode\ndescription: pstack router\ndisable-model-invocation: true\n---\nBody\n');
  fs.mkdirSync(path.join(plugin, '.claude-plugin'));
  fs.writeFileSync(path.join(plugin, '.claude-plugin', 'plugin.json'), '{"name":"pstack"}');

  const root = tempRepo();
  skill(path.join(root, '.agents', 'skills', 'qa'), 'the repo\'s own qa');

  const before = process.env.CLAUDE_CONFIG_DIR;
  process.env.CLAUDE_CONFIG_DIR = config;
  try {
    assert.deepEqual(pickerSkills(root), [
      { name: 'qa', description: 'the repo\'s own qa', source: 'repo', typedOnly: false },
      { name: 'gstack', description: 'the gstack router', source: 'gstack', typedOnly: false },
      { name: 'review', description: 'gstack review', source: 'gstack', typedOnly: false },
      { name: 'pstack:deslop', description: 'pstack deslop', source: 'pstack', typedOnly: false },
      { name: 'pstack:poteto-mode', description: 'pstack router', source: 'pstack', typedOnly: true },
    ]);
  } finally {
    if (before === undefined) delete process.env.CLAUDE_CONFIG_DIR;
    else process.env.CLAUDE_CONFIG_DIR = before;
  }
});

test('a description written as a YAML block is read as one line', () => {
  const root = tempRepo();
  const dir = path.join(root, '.agents', 'skills', 'docs');
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'SKILL.md'),
    '---\nname: docs\ndescription: >-\n  Write docs in the house\n  style.\nlicense: MIT\n---\nBody\n');
  assert.deepEqual(repoSkills(root), [{ name: 'docs', description: 'Write docs in the house style.' }]);
});

test('a personal skill is offered even when a copy of it sits deeper in ~/.claude/skills', () => {
  const config = tempDir();
  skill(path.join(config, 'skills', 'docs-style'), 'the one Claude Code loads');
  // Claude's synced skills land in a nested folder Claude Code doesn't load by name
  skill(path.join(config, 'skills', 'synced', 'account-id', 'docs-style'), 'a synced copy');

  const before = process.env.CLAUDE_CONFIG_DIR;
  process.env.CLAUDE_CONFIG_DIR = config;
  try {
    const offered = pickerSkills(tempRepo()).filter((each) => each.source !== 'repo');
    assert.deepEqual(offered, [{ name: 'docs-style', description: 'the one Claude Code loads', source: 'personal', typedOnly: false }]);
  } finally {
    if (before === undefined) delete process.env.CLAUDE_CONFIG_DIR;
    else process.env.CLAUDE_CONFIG_DIR = before;
  }
});
