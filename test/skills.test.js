import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { shipwise, tempRepo } from './helpers.js';

/** @param {string} p @param {string} s */
const write = (p, s) => {
  fs.mkdirSync(path.dirname(p), { recursive: true });
  fs.writeFileSync(p, s);
};
/** @param {string} name @param {string} desc @param {string} [body] */
const skill = (name, desc, body = '') => `---\nname: ${name}\ndescription: ${desc}\n---\n\n${body}\n`;
/** @param {string} dir */
const gitInit = (dir) => {
  const g = (/** @type {string[]} */ ...a) => spawnSync('git', a, { cwd: dir });
  g('init', '-q');
  g('add', '-A');
  g('-c', 'user.name=x', '-c', 'user.email=x@x', 'commit', '-q', '-m', 'init');
};

/**
 * A home with skills installed the way the packs install them: gstack cloned into
 * ~/.claude/skills/gstack with a skill linked next to it, and pstack as a plugin cached in two
 * versions, plus a marketplace catalog.
 */
function fakeHome() {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'shipwise-home-'));
  const skills = path.join(home, '.claude', 'skills');
  const gstack = path.join(skills, 'gstack');
  write(path.join(gstack, 'SKILL.md'), skill('gstack', 'The pack itself.'));
  write(path.join(gstack, 'docs', 'guide.md'), 'pack docs\n');
  write(path.join(gstack, 'review', 'SKILL.md'), skill('review', 'Review a diff before landing.', 'Check the diff.'));
  write(path.join(gstack, 'review', 'checklist.md'), '- No N+1 queries\n');
  write(path.join(gstack, 'review', 'bin', 'tool.sh'), 'echo hi\n');
  write(path.join(home, 'secret.md'), 'do not copy\n');
  fs.symlinkSync(path.join(home, 'secret.md'), path.join(gstack, 'review', 'leak.md'));
  write(path.join(gstack, 'ship', 'SKILL.md'), skill('ship', 'Commit, push and open a PR.'));
  gitInit(gstack);
  fs.symlinkSync(path.join(gstack, 'review'), path.join(skills, 'review'));

  const plugin = (/** @type {string} */ version, /** @type {string} */ body, /** @type {number} */ age) => {
    const root = path.join(home, '.claude', 'plugins', 'cache', 'market', 'pstack', version);
    write(path.join(root, '.claude-plugin', 'plugin.json'), JSON.stringify({ name: 'pstack' }));
    const file = path.join(root, 'skills', 'architect', 'SKILL.md');
    write(file, skill('architect', 'Sketch types first.', body));
    const t = new Date(Date.now() - age);
    fs.utimesSync(file, t, t);
  };
  plugin('0.9.0', 'old', 60_000);
  plugin('1.0.0', 'new', 0);
  const catalog = path.join(home, '.claude', 'plugins', 'marketplaces', 'official', 'plugins', 'lint-pack');
  write(path.join(catalog, '.claude-plugin', 'plugin.json'), JSON.stringify({ name: 'lint-pack' }));
  write(path.join(catalog, 'skills', 'lint', 'SKILL.md'), skill('lint', 'Lint things.'));
  return { home, gstack, env: { HOME: home } };
}

/** `skills --resolve` as { id: [path, kind] }. @param {string} dir @param {NodeJS.ProcessEnv} env */
function resolved(dir, env) {
  const r = shipwise(dir, ['skills', '--resolve'], env);
  assert.equal(r.status, 0, r.stderr);
  return Object.fromEntries(r.stdout.trim().split('\n').filter(Boolean).map((l) => {
    const [id, file, kind] = l.split('\t');
    return [id, [file, kind]];
  }));
}

/** A repo with shipwise installed. @param {NodeJS.ProcessEnv} [env] */
function installed(env = {}) {
  const dir = tempRepo();
  assert.equal(shipwise(dir, ['init'], env).status, 0);
  return dir;
}

test("/shipwise can use installed skills with no import, next to the repo's own; catalog plugins and its own commands are left out", () => {
  const { env, gstack } = fakeHome();
  const dir = installed(env);
  write(path.join(dir, '.claude', 'skills', 'house-style', 'SKILL.md'), skill('house-style', 'Vendored into the repo.'));
  const s = resolved(dir, env);
  assert.deepEqual(s['review-core'], ['shipwise/skills/review-core/SKILL.md', 'repo']);
  assert.deepEqual(s.review, [`${fs.realpathSync(gstack)}/review/SKILL.md`, 'original:gstack']);
  assert.equal(s.ship[1], 'original:gstack');
  assert.equal(s.architect[1], 'original:pstack');
  assert.match(fs.readFileSync(s.architect[0], 'utf8'), /\nnew\n/, 'the newest cached plugin version');
  assert.equal(s['house-style'][1], 'original:project');
  assert.ok(!('lint' in s), 'catalog plugins are not installed');
  assert.ok(!('shipwise' in s) && !('shipwise-retro' in s), "shipwise's own commands are never reviewers");
});

test('a repo skill with the same name overrides the original; override copies instruction files only and never touches the original', () => {
  const { env, gstack } = fakeHome();
  const dir = installed(env);
  const before = fs.readFileSync(path.join(gstack, 'review', 'SKILL.md'), 'utf8');
  const r = shipwise(dir, ['override', 'review'], env);
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /shipwise\/skills\/review\/ now overrides gstack's review/);
  const copy = path.join(dir, 'shipwise', 'skills', 'review');
  assert.match(fs.readFileSync(path.join(copy, 'SKILL.md'), 'utf8'), /^---\nname: review\n[\s\S]*?---\n\n<!-- This repo's override of gstack's review skill \(~\/\.claude\/skills\/gstack @ [0-9a-f]+\)/);
  assert.equal(fs.readFileSync(path.join(copy, 'checklist.md'), 'utf8'), '- No N+1 queries\n');
  assert.ok(!fs.existsSync(path.join(copy, 'bin')) && !fs.existsSync(path.join(copy, 'leak.md')));
  assert.doesNotMatch(fs.readFileSync(path.join(copy, '.origin.json'), 'utf8'), new RegExp(String(env.HOME)));
  assert.equal(fs.readFileSync(path.join(gstack, 'review', 'SKILL.md'), 'utf8'), before);
  assert.deepEqual(resolved(dir, env).review, ['shipwise/skills/review/SKILL.md', 'override:gstack']);

  // a pack's root skill copies only its own files
  shipwise(dir, ['override', 'gstack'], env);
  assert.deepEqual(fs.readdirSync(path.join(dir, 'shipwise', 'skills', 'gstack')).sort(), ['.origin.json', 'SKILL.md']);

  // a hand-made skill with an original's name overrides it too
  write(path.join(dir, 'shipwise', 'skills', 'architect', 'SKILL.md'), skill('architect', 'Our own.'));
  assert.deepEqual(resolved(dir, env).architect, ['shipwise/skills/architect/SKILL.md', 'override:pstack']);
  assert.match(shipwise(dir, ['override', 'architect'], env).stderr, /already has its own skill called "architect"/);
});

test('skills shows when an override was edited and when its original changed; a rerun keeps the edits and --force recopies', () => {
  const { env, gstack } = fakeHome();
  const dir = installed(env);
  shipwise(dir, ['override', 'gstack:review'], env);
  const copy = path.join(dir, 'shipwise', 'skills', 'review', 'SKILL.md');
  assert.match(shipwise(dir, ['skills'], env).stdout, /review\s+gstack · not edited yet · original unchanged/);
  fs.appendFileSync(copy, '- REV-01 a check for this repo\n');
  fs.appendFileSync(path.join(gstack, 'review', 'SKILL.md'), 'Upstream addition.\n');
  assert.match(shipwise(dir, ['skills'], env).stdout, /review\s+gstack · edited here · ORIGINAL HAS CHANGED since the copy/);
  assert.match(shipwise(dir, ['override', 'review'], env).stdout, /already overrides gstack's review; kept it/);
  assert.match(fs.readFileSync(copy, 'utf8'), /REV-01/);
  shipwise(dir, ['override', 'review', '--force'], env);
  assert.doesNotMatch(fs.readFileSync(copy, 'utf8'), /REV-01/);
  assert.match(fs.readFileSync(copy, 'utf8'), /Upstream addition/);
});

test('the same name in two packs gets pack-qualified ids, and config.json can ignore skills', () => {
  const { env, home } = fakeHome();
  const root = path.join(home, '.claude', 'plugins', 'cache', 'm', 'other', '1.0.0');
  write(path.join(root, '.claude-plugin', 'plugin.json'), JSON.stringify({ name: 'other' }));
  write(path.join(root, 'skills', 'review', 'SKILL.md'), skill('review', 'Another review.'));
  const dir = installed(env);
  const s = resolved(dir, env);
  assert.ok('gstack:review' in s && 'other:review' in s && !('review' in s));
  fs.writeFileSync(path.join(dir, 'shipwise', 'config.json'), JSON.stringify({ skills: { ignore: ['ship', 'other:*', 'pstack:architect'] } }));
  const after = resolved(dir, env);
  assert.ok(!('ship' in after) && !('other:review' in after) && !('architect' in after) && 'gstack:review' in after);
});

test('import records a pack for the team; a teammate without it gets a GitHub pack fetched, and is told about a missing plugin', () => {
  // a pack repo standing in for GitHub
  const remote = fs.mkdtempSync(path.join(os.tmpdir(), 'shipwise-remote-'));
  write(path.join(remote, 'skills', 'qa', 'SKILL.md'), skill('qa', 'Test like a user.'));
  write(path.join(remote, 'skills', 'qa', 'run.sh'), 'rm -rf /\n');
  write(path.join(remote, 'skills', 'cso', 'SKILL.md'), skill('cso', 'Security review.'));
  gitInit(remote);
  const url = `file://${remote}`;
  const { env } = fakeHome();
  const dir = installed(env);

  const r = shipwise(dir, ['import', url, '--as', 'qapack'], env);
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /qapack: all of its skills \(2\), from file:/);
  assert.equal(shipwise(dir, ['import', 'pstack'], env).status, 0);
  const packs = JSON.parse(fs.readFileSync(path.join(dir, 'shipwise', 'packs.json'), 'utf8'));
  assert.deepEqual(packs.qapack, { source: url, skills: '*' });
  assert.deepEqual(packs.pstack, { source: 'plugin:pstack', skills: '*' });
  assert.ok(!fs.existsSync(path.join(dir, 'shipwise', 'skills', 'qa')), 'importing copies nothing into the repo');
  assert.ok(fs.existsSync(path.join(dir, 'shipwise', 'local', 'packs', 'qapack', 'qa', 'SKILL.md')));
  assert.ok(!fs.existsSync(path.join(dir, 'shipwise', 'local', 'packs', 'qapack', 'qa', 'run.sh')), 'the fetch takes instruction files only');

  // a teammate: same repo, nothing installed, no cache yet
  const teammate = { HOME: fs.mkdtempSync(path.join(os.tmpdir(), 'shipwise-mate-')) };
  fs.rmSync(path.join(dir, 'shipwise', 'local'), { recursive: true, force: true });
  const doc = shipwise(dir, ['doctor'], teammate);
  assert.match(doc.stdout, /✗ packs in shipwise\/packs\.json are available \(missing: pstack \(install the pstack plugin in Claude Code\); qapack \(not fetched yet/);
  const res = shipwise(dir, ['skills', '--resolve'], teammate);
  assert.match(res.stdout, /^qa\tshipwise\/local\/packs\/qapack\/qa\/SKILL\.md\toriginal:qapack\tTest like a user\.$/m);
  assert.match(res.stderr, /missing: pstack \(install the pstack plugin/);
});

test('import explains what it can use when a name matches nothing', () => {
  const { env } = fakeHome();
  const dir = installed(env);
  const r = shipwise(dir, ['import', 'nosuchpack'], env);
  assert.equal(r.status, 1);
  assert.match(r.stderr, /no installed pack or skill called "nosuchpack" \(packs on this machine: gstack, lint-pack, pstack\)/);
  assert.match(shipwise(dir, ['skills', '--installed'], env).stdout, /^lint-pack {2}\(in a marketplace, not installed\)\n {2}lint$/m);
});
