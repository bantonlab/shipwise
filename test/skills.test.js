/**
 * Tests how shipwise finds and manages skills: resolving installed skill packs next to the
 * repo's own, overriding a pack's skill with a repo copy, ignoring skills in config.json, and
 * importing packs so teammates get them too.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { shipwise, tempRepo } from './helpers.js';

/**
 * Writes a file, creating its folder first.
 *
 * @param {string} file - The file to write.
 * @param {string} content - What to write.
 */
function write(file, content) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, content);
}

/**
 * A SKILL.md with frontmatter.
 *
 * @param {string} name - The skill's name.
 * @param {string} description - The skill's description.
 * @param {string} [body] - The instructions after the frontmatter.
 * @returns {string} The file's contents.
 */
function skill(name, description, body = '') {
  return `---\nname: ${name}\ndescription: ${description}\n---\n\n${body}\n`;
}

/**
 * Makes a folder a git repo and commits everything in it.
 *
 * @param {string} dir - The folder.
 */
function gitInit(dir) {
  /**
   * Runs git in the folder.
   *
   * @param {...string} args - The git arguments.
   */
  function git(...args) {
    spawnSync('git', args, { cwd: dir });
  }

  git('init', '-q');
  git('add', '-A');
  git('-c', 'user.name=x', '-c', 'user.email=x@x', 'commit', '-q', '-m', 'init');
}

/**
 * A home with skills installed the way the packs install them: gstack cloned into
 * ~/.claude/skills/gstack with a skill linked next to it, and pstack as a plugin cached in two
 * versions, plus a marketplace catalog.
 *
 * @returns {{ home: string, gstack: string, env: { HOME: string } }} The home folder, the
 *   gstack clone in it, and the environment that points the CLI at it.
 */
function fakeHome() {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'shipwise-home-'));
  const skillsDir = path.join(home, '.claude', 'skills');
  const gstack = path.join(skillsDir, 'gstack');

  // gstack: a git clone holding the pack's root skill, its docs and two skills
  write(path.join(gstack, 'SKILL.md'), skill('gstack', 'The pack itself.'));
  write(path.join(gstack, 'docs', 'guide.md'), 'pack docs\n');
  write(
    path.join(gstack, 'review', 'SKILL.md'),
    skill('review', 'Review a diff before landing.', 'Check the diff.'),
  );
  write(path.join(gstack, 'review', 'checklist.md'), '- No N+1 queries\n');
  write(path.join(gstack, 'review', 'bin', 'tool.sh'), 'echo hi\n');
  // a link out of the pack, which an override must never follow and copy
  write(path.join(home, 'secret.md'), 'do not copy\n');
  fs.symlinkSync(path.join(home, 'secret.md'), path.join(gstack, 'review', 'leak.md'));
  write(path.join(gstack, 'ship', 'SKILL.md'), skill('ship', 'Commit, push and open a PR.'));
  gitInit(gstack);
  // gstack's setup links each skill into ~/.claude/skills; the link must still resolve to gstack
  fs.symlinkSync(path.join(gstack, 'review'), path.join(skillsDir, 'review'));

  /**
   * Caches one version of the pstack plugin, with its architect skill.
   *
   * @param {string} version - The plugin version, its cache folder's name.
   * @param {string} body - The architect skill's instructions, to tell versions apart.
   * @param {number} age - How long ago, in ms, the skill was written.
   */
  function plugin(version, body, age) {
    const root = path.join(home, '.claude', 'plugins', 'cache', 'market', 'pstack', version);
    write(path.join(root, '.claude-plugin', 'plugin.json'), JSON.stringify({ name: 'pstack' }));
    const file = path.join(root, 'skills', 'architect', 'SKILL.md');
    write(file, skill('architect', 'Sketch types first.', body));
    const time = new Date(Date.now() - age);
    fs.utimesSync(file, time, time);
  }

  plugin('0.9.0', 'old', 60_000);
  plugin('1.0.0', 'new', 0);

  // a plugin a marketplace offers but that isn't installed
  const catalog = path.join(
    home, '.claude', 'plugins', 'marketplaces', 'official', 'plugins', 'lint-pack',
  );
  write(path.join(catalog, '.claude-plugin', 'plugin.json'), JSON.stringify({ name: 'lint-pack' }));
  write(path.join(catalog, 'skills', 'lint', 'SKILL.md'), skill('lint', 'Lint things.'));

  return { home, gstack, env: { HOME: home } };
}

/**
 * The skills `shipwise skills --resolve` finds, by id.
 *
 * @param {string} dir - The repo.
 * @param {NodeJS.ProcessEnv} env - The environment, with the fake HOME.
 * @returns {Record<string, string[]>} Each skill's id mapped to [path, kind].
 */
function resolved(dir, env) {
  const result = shipwise(dir, ['skills', '--resolve'], env);
  assert.equal(result.status, 0, result.stderr);

  const lines = result.stdout.trim().split('\n').filter(Boolean);
  return Object.fromEntries(lines.map((line) => {
    const [id, file, kind] = line.split('\t');
    return [id, [file, kind]];
  }));
}

/**
 * A repo with shipwise installed.
 *
 * @param {NodeJS.ProcessEnv} [env] - The environment for `shipwise init`.
 * @returns {string} The repo's folder.
 */
function installed(env = {}) {
  const dir = tempRepo();
  assert.equal(shipwise(dir, ['init'], env).status, 0);

  return dir;
}

test("/shipwise can use installed skills with no import, next to the repo's own; catalog plugins and its own commands are left out", () => {
  const { env, gstack } = fakeHome();
  const dir = installed(env);
  write(
    path.join(dir, '.claude', 'skills', 'house-style', 'SKILL.md'),
    skill('house-style', 'Vendored into the repo.'),
  );

  const skills = resolved(dir, env);

  assert.deepEqual(skills['review-core'], ['shipwise/skills/review-core/SKILL.md', 'repo']);
  assert.deepEqual(
    skills.review,
    [`${fs.realpathSync(gstack)}/review/SKILL.md`, 'original:gstack'],
  );
  assert.equal(skills.ship[1], 'original:gstack');
  assert.equal(skills.architect[1], 'original:pstack');
  assert.match(
    fs.readFileSync(skills.architect[0], 'utf8'),
    /\nnew\n/,
    'the newest cached plugin version',
  );
  assert.equal(skills['house-style'][1], 'original:project');
  assert.ok(!('lint' in skills), 'catalog plugins are not installed');
  assert.ok(
    !('shipwise' in skills) && !('shipwise-retro' in skills),
    "shipwise's own commands are never reviewers",
  );
});

test('a repo skill with the same name overrides the original; override copies instruction files only and never touches the original', () => {
  const { env, gstack } = fakeHome();
  const dir = installed(env);
  const original = path.join(gstack, 'review', 'SKILL.md');
  const before = fs.readFileSync(original, 'utf8');

  const result = shipwise(dir, ['override', 'review'], env);

  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /shipwise\/skills\/review\/ now overrides gstack's review/);
  const copy = path.join(dir, 'shipwise', 'skills', 'review');
  assert.match(
    fs.readFileSync(path.join(copy, 'SKILL.md'), 'utf8'),
    /^---\nname: review\n[\s\S]*?---\n\n<!-- This repo's override of gstack's review skill \(~\/\.claude\/skills\/gstack @ [0-9a-f]+\)/,
  );
  assert.equal(fs.readFileSync(path.join(copy, 'checklist.md'), 'utf8'), '- No N+1 queries\n');
  assert.ok(!fs.existsSync(path.join(copy, 'bin')) && !fs.existsSync(path.join(copy, 'leak.md')));
  assert.doesNotMatch(
    fs.readFileSync(path.join(copy, '.origin.json'), 'utf8'),
    new RegExp(String(env.HOME)),
  );
  assert.equal(fs.readFileSync(original, 'utf8'), before);
  assert.deepEqual(
    resolved(dir, env).review,
    ['shipwise/skills/review/SKILL.md', 'override:gstack'],
  );

  // a pack's root skill copies only its own files
  shipwise(dir, ['override', 'gstack'], env);
  assert.deepEqual(
    fs.readdirSync(path.join(dir, 'shipwise', 'skills', 'gstack')).sort(),
    ['.origin.json', 'SKILL.md'],
  );

  // a hand-made skill with an original's name overrides it too
  write(
    path.join(dir, 'shipwise', 'skills', 'architect', 'SKILL.md'),
    skill('architect', 'Our own.'),
  );
  assert.deepEqual(
    resolved(dir, env).architect,
    ['shipwise/skills/architect/SKILL.md', 'override:pstack'],
  );
  assert.match(
    shipwise(dir, ['override', 'architect'], env).stderr,
    /already has its own skill called "architect"/,
  );
});

test('skills shows when an override was edited and when its original changed; a rerun keeps the edits and --force recopies', () => {
  const { env, gstack } = fakeHome();
  const dir = installed(env);
  shipwise(dir, ['override', 'gstack:review'], env);
  const copy = path.join(dir, 'shipwise', 'skills', 'review', 'SKILL.md');

  assert.match(
    shipwise(dir, ['skills'], env).stdout,
    /review\s+gstack · not edited yet · original unchanged/,
  );

  fs.appendFileSync(copy, '- REV-01 a check for this repo\n');
  fs.appendFileSync(path.join(gstack, 'review', 'SKILL.md'), 'Upstream addition.\n');

  assert.match(
    shipwise(dir, ['skills'], env).stdout,
    /review\s+gstack · edited here · ORIGINAL HAS CHANGED since the copy/,
  );
  assert.match(
    shipwise(dir, ['override', 'review'], env).stdout,
    /already overrides gstack's review; kept it/,
  );
  assert.match(fs.readFileSync(copy, 'utf8'), /REV-01/);

  shipwise(dir, ['override', 'review', '--force'], env);

  assert.doesNotMatch(fs.readFileSync(copy, 'utf8'), /REV-01/);
  assert.match(fs.readFileSync(copy, 'utf8'), /Upstream addition/);
});

test('the same name in two packs gets pack-qualified ids, and config.json can ignore skills', () => {
  const { env, home } = fakeHome();
  // a second plugin with a review skill, clashing with gstack's
  const root = path.join(home, '.claude', 'plugins', 'cache', 'm', 'other', '1.0.0');
  write(path.join(root, '.claude-plugin', 'plugin.json'), JSON.stringify({ name: 'other' }));
  write(path.join(root, 'skills', 'review', 'SKILL.md'), skill('review', 'Another review.'));
  const dir = installed(env);

  const skills = resolved(dir, env);

  assert.ok('gstack:review' in skills && 'other:review' in skills && !('review' in skills));

  const config = { skills: { ignore: ['ship', 'other:*', 'pstack:architect'] } };
  fs.writeFileSync(path.join(dir, 'shipwise', 'config.json'), JSON.stringify(config));
  const after = resolved(dir, env);

  assert.ok(
    !('ship' in after)
      && !('other:review' in after)
      && !('architect' in after)
      && 'gstack:review' in after,
  );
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

  const imported = shipwise(dir, ['import', url, '--as', 'qapack'], env);

  assert.equal(imported.status, 0, imported.stderr);
  assert.match(imported.stdout, /qapack: all of its skills \(2\), from file:/);
  assert.equal(shipwise(dir, ['import', 'pstack'], env).status, 0);
  const packs = JSON.parse(fs.readFileSync(path.join(dir, 'shipwise', 'packs.json'), 'utf8'));
  assert.deepEqual(packs.qapack, { source: url, skills: '*' });
  assert.deepEqual(packs.pstack, { source: 'plugin:pstack', skills: '*' });
  assert.ok(
    !fs.existsSync(path.join(dir, 'shipwise', 'skills', 'qa')),
    'importing copies nothing into the repo',
  );
  const fetchedQa = path.join(dir, 'shipwise', 'local', 'packs', 'qapack', 'qa');
  assert.ok(fs.existsSync(path.join(fetchedQa, 'SKILL.md')));
  assert.ok(
    !fs.existsSync(path.join(fetchedQa, 'run.sh')),
    'the fetch takes instruction files only',
  );

  // A teammate: same repo, but an empty HOME (no gstack, no pstack plugin) and no fetched
  // packs yet, since shipwise/local/ isn't committed. qapack can be fetched from its source;
  // pstack is a plugin they have to install themselves.
  const teammate = { HOME: fs.mkdtempSync(path.join(os.tmpdir(), 'shipwise-mate-')) };
  fs.rmSync(path.join(dir, 'shipwise', 'local'), { recursive: true, force: true });

  const doctor = shipwise(dir, ['doctor'], teammate);

  assert.match(
    doctor.stdout,
    /✗ packs in shipwise\/packs\.json are available \(missing: pstack \(install the pstack plugin in Claude Code\); qapack \(not fetched yet/,
  );

  const resolve = shipwise(dir, ['skills', '--resolve'], teammate);

  assert.match(
    resolve.stdout,
    /^qa\tshipwise\/local\/packs\/qapack\/qa\/SKILL\.md\toriginal:qapack\tTest like a user\.$/m,
  );
  assert.match(resolve.stderr, /missing: pstack \(install the pstack plugin/);
});

test('import explains what it can use when a name matches nothing', () => {
  const { env } = fakeHome();
  const dir = installed(env);

  const result = shipwise(dir, ['import', 'nosuchpack'], env);

  assert.equal(result.status, 1);
  assert.match(
    result.stderr,
    /no installed pack or skill called "nosuchpack" \(packs on this machine: gstack, lint-pack, pstack\)/,
  );
  assert.match(
    shipwise(dir, ['skills', '--installed'], env).stdout,
    /^lint-pack {2}\(in a marketplace, not installed\)\n {2}lint$/m,
  );
});
