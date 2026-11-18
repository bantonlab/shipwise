#!/usr/bin/env node
/**
 * shipwise: installs /shipwise and /shipwise-setup into a repo, and reports on their runs.
 * The work itself happens in Claude Code: /shipwise-setup once, then /shipwise for each task.
 *
 *   shipwise init [--force]
 *       Add shipwise to this repo: the 3 commands, agents, Stop hook, starter skills, rubric
 *       and CLAUDE.md section. Nothing is committed.
 *
 *   shipwise upgrade [--to <tag>] [--force]
 *       Update shipwise's own files to the newest (or a given) version. Files edited in the
 *       repo are kept, with the new version in shipwise/local/upgrade/ to merge. The repo's
 *       skills, rubric, tasks and scores are never touched.
 *
 *   shipwise skills [--installed | --resolve | --update]
 *       The skills /shipwise can use, and where each is read from. --installed lists the
 *       skills on this machine by pack; --update refetches packs from GitHub.
 *
 *   shipwise override <name | pack:name> [--force]
 *       Copy a skill from outside the repo (gstack, pstack, …) into shipwise/skills/ so it
 *       can be changed for this repo. The copy then wins over the original.
 *
 *   shipwise import <pack | pack:skill | owner/repo | URL | path> [--as <pack>] [--only a,b]
 *       Record a pack in shipwise/packs.json so every teammate's /shipwise can use it,
 *       fetched from GitHub when it isn't installed. Installed skills are used without it.
 *
 *   shipwise tasks [--tidy]      Your tasks. --tidy numbers new ones and archives finished ones.
 *   shipwise status              Runs in progress, the measures, and recent scores.
 *   shipwise report [--no-open]  Write shipwise/local/report.html and open it.
 *   shipwise doctor              Check the install.
 *   shipwise version
 */
import fs from 'node:fs';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { errorMessage } from '../lib/errors.js';
import { PKG, doctor, install, upgrade } from '../lib/install.js';
import { renderReport } from '../lib/report.js';
import {
  declarePack,
  fetchPack,
  installedSkills,
  overrideSkill,
  readPacks,
  resolveSkills,
} from '../lib/skills.js';
import { duplicateTasks, listTasks, tidyTasks } from '../lib/tasks.js';
import {
  DIR,
  accuracy,
  git,
  listRuns,
  overall,
  readRubric,
  readScores,
  repoRoot,
  userSlug,
} from '../lib/runs.js';

// ---------------------------------------------------------------------------------------------
// Setup and the repo's wrapper

const MANIFEST = JSON.parse(fs.readFileSync(path.join(PKG, 'package.json'), 'utf8'));
const VERSION = MANIFEST.version;

/**
 * Where the repo's wrapper fetches shipwise from: a pinned git tag, or this checkout when
 * developing locally.
 */
const SOURCE = process.env.SHIPWISE_SOURCE
  ?? (fs.existsSync(path.join(PKG, '.git'))
    ? `local:${PKG}`
    : `${MANIFEST.shipwise.source}#v${VERSION}`);

/**
 * Prints an error and exits with status 1.
 *
 * @param {string} msg - What went wrong, without the "shipwise: " prefix.
 * @returns {never} Never returns.
 */
function die(msg) {
  console.error(`shipwise: ${msg}`);
  process.exit(1);
}

/**
 * Runs a step that may throw, and exits with its message when it does.
 *
 * @template T
 * @param {() => T} step - The step to run.
 * @returns {T} What the step returned.
 */
function orDie(step) {
  try {
    return step();
  } catch (err) {
    return die(errorMessage(err));
  }
}

/**
 * The root of the git repo the command runs in, or exits when there isn't one.
 *
 * @returns {string} The repo root.
 */
function findRepoRoot() {
  return repoRoot(process.cwd()) ?? die('not inside a git repository');
}

/**
 * The committed shipwise/cli wrapper, which runs the version this repo is pinned to.
 *
 * It honours SHIPWISE_HOME so a developer can point any repo at their own checkout without
 * changing the committed file.
 *
 * @returns {string} The shell script.
 */
function wrapperScript() {
  const run = SOURCE.startsWith('local:')
    ? `exec node "${SOURCE.slice('local:'.length)}/bin/shipwise.js" "$@"`
    : `exec npx -y "${SOURCE}" "$@"`;

  return [
    '#!/usr/bin/env sh',
    `# Runs shipwise ${VERSION}. To upgrade: ./shipwise/cli upgrade`,
    '# SHIPWISE_HOME=<path to a checkout> runs a local copy instead.',
    'if [ -n "$SHIPWISE_HOME" ]; then exec node "$SHIPWISE_HOME/bin/shipwise.js" "$@"; fi',
    run,
    '',
  ].join('\n');
}

/**
 * The command that opens a file in its default app, per platform.
 *
 * @type {Record<string, string>}
 */
const OPENERS = { darwin: 'open', win32: 'explorer' };

/**
 * Opens a file in its default app, without waiting for it or failing when it can't.
 *
 * @param {string} file - The file to open.
 */
function openFile(file) {
  const cmd = OPENERS[process.platform] ?? 'xdg-open';
  try {
    spawn(cmd, [file], { stdio: 'ignore', detached: true }).on('error', () => {}).unref();
  } catch {
    // printing the path is enough
  }
}

// ---------------------------------------------------------------------------------------------
// Commands: tasks, runs and the report

/**
 * A score for display: one decimal place, or "-" when there's none.
 *
 * @param {number | null} value - The score.
 * @returns {string} The formatted score.
 */
function formatNumber(value) {
  return value === null ? '-' : String(Math.round(value * 10) / 10);
}

/**
 * A ratio for display as a whole percentage, or "-" when there's none.
 *
 * @param {number | null} value - The ratio, 0 to 1.
 * @returns {string} The formatted percentage.
 */
function formatPercent(value) {
  return value === null ? '-' : `${Math.round(value * 100)}%`;
}

/**
 * How `shipwise status` describes each run status.
 *
 * @type {Record<string, string>}
 */
const STATUS_LABELS = {
  running: 'running',
  waiting: 'NEEDS YOUR ANSWER',
  review: 'READY FOR YOU TO TEST',
};

/**
 * `shipwise status`: runs in progress, then accuracy and the most recent retros.
 */
function cmdStatus() {
  const root = findRepoRoot();

  const runs = listRuns(root);
  if (!runs.length) console.log('No runs in progress.');
  for (const run of runs) {
    const what = STATUS_LABELS[run.status ?? ''] ?? run.status;
    const title = run.title ? ` · ${run.title}` : '';
    const note = run.note ? `\n    ${run.note}` : '';
    const stage = run.stage ?? '?';
    console.log(`Task ${run.task} (${run.user}): ${what}, stage ${stage}${title}${note}`);
  }

  const scores = readScores(root);
  if (!scores.length) return;

  const stats = accuracy(scores);
  const summary = [
    `first-pass yield ${formatPercent(stats.yield)}`,
    `escapes per task ${formatNumber(stats.escapes)}`,
    `self-score gap ${formatNumber(stats.gap)} pts`,
    `review precision ${formatPercent(stats.precision)}`,
    `review recall ${formatPercent(stats.recall)}`,
  ].join(' · ');
  console.log(`\nLast ${stats.retros} retros: ${summary}`);

  console.log('Recent retros (you / self-score):');
  for (const score of scores.slice(-5).reverse()) {
    const user = formatNumber(overall(score, 'user'));
    const ai = formatNumber(overall(score, 'ai'));
    const note = score.note ? `  ${score.note}` : '';
    console.log(`  ${score.date}  Task ${score.task ?? '?'}  ${user} / ${ai}${note}`);
  }
}

/**
 * `shipwise report`: writes shipwise/local/report.html and opens it.
 *
 * @param {object} opts - Parsed flags.
 * @param {boolean} opts.open - Open the report; false (--no-open) only writes it.
 */
function cmdReport(opts) {
  const root = findRepoRoot();

  const scores = readScores(root);
  const html = renderReport({
    repo: path.basename(root),
    runs: listRuns(root),
    scores,
    rubric: readRubric(root, scores),
    skills: resolveSkills(root, { fetch: false }).skills,
    generated: new Date(),
  });

  const out = path.join(root, DIR, 'local', 'report.html');
  fs.mkdirSync(path.dirname(out), { recursive: true });
  fs.writeFileSync(out, html);
  console.log(path.relative(process.cwd(), out) || out);

  if (opts.open) openFile(out);
}

/**
 * Task numbers for display, as "Task 1, Task 2".
 *
 * @param {number[]} numbers - The task numbers.
 * @returns {string} The list.
 */
function taskNames(numbers) {
  return numbers.map((n) => `Task ${n}`).join(', ');
}

/**
 * `shipwise tasks`: lists your tasks, or with --tidy numbers new ones and archives finished
 * ones. Either way it warns about task numbers used twice.
 *
 * @param {object} opts - Parsed flags.
 * @param {boolean} [opts.tidy] - Tidy the task list instead of listing it.
 */
function cmdTasks(opts) {
  const root = findRepoRoot();
  const user = userSlug(root);

  if (opts.tidy) {
    const { numbered, archived } = tidyTasks(root, user);
    if (numbered.length) console.log(`Numbered: ${taskNames(numbered)}`);
    if (archived.length) {
      console.log(`Archived: ${taskNames(archived)} (${DIR}/tasks/${user}/archive/)`);
    }
    if (!numbered.length && !archived.length) console.log('Nothing to tidy.');
  }

  for (const dup of duplicateTasks(root, user)) {
    const files = dup.files.join(', ');
    console.error(`! Task ${dup.number} is used more than once (${files}). Renumber one.`);
  }
  if (opts.tidy) return;

  const tasks = listTasks(root, user);
  if (!tasks.length) console.log(`No tasks in ${DIR}/tasks/${user}/tasks.md`);
  for (const task of tasks) {
    const mark = task.result ? '✓' : '·';
    const title = task.title ? `: ${task.title}` : '';
    console.log(`${mark} Task ${task.number ?? '?'}${title}`);
  }
}

// ---------------------------------------------------------------------------------------------
// Commands: skills and packs

/**
 * Pack sources `shipwise skills --update` can refetch: GitHub, https and file sources.
 * Installed packs and plugins are updated by whatever installed them.
 */
const FETCHABLE = /^(github:|https:|file:)|^[\w.-]+\/[\w.-]+$/;

/**
 * A skill folder as /shipwise should read it: relative to the repo when it's inside it, else
 * absolute.
 *
 * @param {string} root - The repo root.
 * @param {string} dir - The skill's folder.
 * @returns {string} The path to show.
 */
function displayPath(root, dir) {
  const rel = path.relative(root, dir);

  return rel.startsWith('..') ? dir : rel;
}

/**
 * `shipwise skills`: the skills /shipwise can use and where each comes from.
 *
 * @param {object} opts - Parsed flags.
 * @param {boolean} [opts.installed] - List every skill on this machine by pack instead.
 * @param {boolean} [opts.resolve] - Print the machine-readable list /shipwise reads.
 * @param {boolean} [opts.update] - Refetch declared packs from their sources first.
 */
function cmdSkills(opts) {
  if (opts.installed) {
    printInstalledSkills();
    return;
  }

  const root = findRepoRoot();
  if (opts.update) updatePacks(root);

  const { skills, missing } = resolveSkills(root, { fetch: !!opts.resolve });
  if (opts.resolve) {
    printResolvedSkills(root, skills, missing);
    return;
  }

  printSkillSummary(skills, missing);
}

/**
 * Prints every skill on this machine outside the repo, grouped by pack.
 */
function printInstalledSkills() {
  const all = installedSkills({ catalog: true });
  if (!all.length) console.log('No skills on this machine outside the repo.');

  let pack = '';
  for (const skill of all) {
    if (skill.pack !== pack) {
      const gap = pack ? '\n' : '';
      pack = skill.pack;
      const inPack = all.filter((other) => other.pack === pack);
      const catalog = inPack.every((other) => other.where === 'catalog');
      const note = catalog ? '  (in a marketplace, not installed)' : '';
      console.log(`${gap}${pack}${note}`);
    }
    console.log(`  ${skill.name}`);
  }
}

/**
 * Refetches each declared pack that comes from a fetchable source. A pack that fails is
 * reported and the rest carry on.
 *
 * @param {string} root - The repo root.
 */
function updatePacks(root) {
  for (const [pack, entry] of Object.entries(readPacks(root))) {
    if (!FETCHABLE.test(entry.source)) continue;

    try {
      const fetched = fetchPack(root, pack, entry.source);
      console.log(`${pack}: fetched ${fetched.length} skills from ${entry.source}`);
    } catch (err) {
      console.error(`${pack}: ${errorMessage(err)}`);
    }
  }
}

/**
 * Prints the list /shipwise reads: one tab-separated line per usable skill, with missing ones
 * on stderr.
 *
 * @param {string} root - The repo root.
 * @param {import('../lib/skills.js').Skill[]} skills - The resolved skills.
 * @param {string[]} missing - Skills the repo names that weren't found.
 */
function printResolvedSkills(root, skills, missing) {
  for (const skill of skills) {
    const file = `${displayPath(root, skill.dir)}/SKILL.md`;
    const kind = skill.pack ? `${skill.kind}:${skill.pack}` : skill.kind;
    console.log(`${skill.id}\t${file}\t${kind}\t${skill.description}`);
  }
  for (const name of missing) console.error(`missing: ${name}`);
}

/**
 * How `shipwise skills` describes an override's original.
 *
 * @type {Record<string, string>}
 */
const UPSTREAM_LABELS = {
  same: 'original unchanged',
  changed: 'ORIGINAL HAS CHANGED since the copy',
  gone: 'original not found here',
};

/**
 * Prints the repo's skills, its overrides and the originals it uses as they are.
 *
 * @param {import('../lib/skills.js').Skill[]} skills - The resolved skills.
 * @param {string[]} missing - Skills the repo names that weren't found.
 */
function printSkillSummary(skills, missing) {
  const own = skills.filter((skill) => skill.kind === 'repo');
  const overrides = skills.filter((skill) => skill.kind === 'override');
  const originals = skills.filter((skill) => skill.kind === 'original');

  const ownIds = own.map((skill) => skill.id).join(', ') || 'none';
  console.log(`The repo's own (${DIR}/skills/):\n  ${ownIds}`);

  const noOverrides = overrides.length ? '' : ' none';
  console.log(`\nOverrides (${DIR}/skills/, used instead of the original):${noOverrides}`);
  for (const skill of overrides) {
    const upstream = UPSTREAM_LABELS[skill.upstream ?? 'gone'];
    const edited = skill.edited ? 'edited here' : 'not edited yet';
    console.log(`  ${skill.id.padEnd(24)} ${skill.pack} · ${edited} · ${upstream}`);
  }

  const noOriginals = originals.length ? '' : ' none';
  console.log(`\nUsed as they are, from outside ${DIR}/skills/:${noOriginals}`);
  /** @type {Map<string, string[]>} */
  const byPack = new Map();
  for (const skill of originals) {
    const key = `${skill.pack} (${skill.where})`;
    byPack.set(key, [...(byPack.get(key) ?? []), skill.id]);
  }
  for (const [key, ids] of byPack) console.log(`  ${key}: ${ids.join(', ')}`);

  for (const name of missing) console.log(`\n! missing: ${name}`);
}

/**
 * `shipwise import`: records a pack in shipwise/packs.json so every teammate's /shipwise can
 * use it.
 *
 * @param {string | undefined} ref - The pack: installed name, pack:skill, owner/repo, URL or path.
 * @param {object} opts - Parsed flags.
 * @param {string} [opts.as] - The name to record the pack under.
 * @param {string} [opts.only] - Comma-separated skills to use from the pack.
 */
function cmdImport(ref, opts) {
  if (!ref) {
    die('say which pack: an installed pack (gstack), pack:skill, owner/repo, a URL or a path');
  }
  const root = findRepoRoot();
  if (opts.as && !/^[a-z0-9][a-z0-9._-]*$/.test(opts.as)) {
    die('--as takes lowercase letters, digits, ".", "_" and "-"');
  }

  const only = opts.only
    ? opts.only.split(',').map((name) => name.trim()).filter(Boolean)
    : undefined;
  const res = orDie(() => declarePack(root, ref, { as: opts.as, only }));

  let which = res.skills.join(', ');
  if (res.all) {
    const count = res.skills.length ? ` (${res.skills.length})` : '';
    which = `all of its skills${count}`;
  }
  console.log(`${res.pack}: ${which}, from ${res.source}. Recorded in ${DIR}/packs.json.`);

  if (res.installed) {
    console.log(
      `It's installed here, so /shipwise already used it. Recording it means teammates get it too.`,
    );
  }
  if (res.source.startsWith('plugin:')) {
    console.log(
      `Teammates need the ${res.pack} plugin installed; ./shipwise/cli doctor tells them.`,
    );
  } else if (!res.installed) {
    console.log(
      `Teammates without it installed get it fetched into ${DIR}/local/packs/ `
        + '(instruction files only).',
    );
  }
  console.log(
    'Nothing was copied into the repo. '
      + 'To change one of its skills for this repo: ./shipwise/cli override <name>',
  );
}

/**
 * `shipwise override`: copies a skill from outside the repo into shipwise/skills/ so it can be
 * changed for this repo.
 *
 * @param {string | undefined} ref - The skill: a name, or pack:name.
 * @param {object} opts - Parsed flags.
 * @param {boolean} [opts.force] - Recopy the original over an existing override.
 */
function cmdOverride(ref, opts) {
  if (!ref) die('say which skill: a name, or pack:name');
  const root = findRepoRoot();

  const res = orDie(() => overrideSkill(root, ref, { force: opts.force }));
  const rel = path.relative(root, res.dir);
  if (res.kept) {
    console.log(
      `${rel}/ already overrides ${res.pack}'s ${res.name}; kept it. `
        + '--force recopies the original, replacing the repo\'s edits.',
    );
    return;
  }

  console.log(
    `${rel}/ now overrides ${res.pack}'s ${res.name} in shipwise runs. The original is unchanged.`,
  );
  if (res.skipped.length) {
    const shown = res.skipped.slice(0, 5).join(', ');
    const more = res.skipped.length > 5 ? ` and ${res.skipped.length - 5} more` : '';
    console.log(`Not copied (only instruction files are): ${shown}${more}`);
  }
}

// ---------------------------------------------------------------------------------------------
// Install and upgrade

/**
 * `shipwise init`: adds shipwise to the repo. Nothing is committed.
 *
 * @param {object} opts - Parsed flags.
 * @param {boolean} [opts.force] - Install even with uncommitted changes.
 */
function cmdInit(opts) {
  const root = findRepoRoot();
  if (git(['status', '--porcelain'], root) && !opts.force) {
    die(
      'the working tree has uncommitted changes. Commit or stash them first so the install '
        + 'diff is easy to review (or pass --force).',
    );
  }

  const user = userSlug(root);
  const changed = orDie(() => install(root, {
    user,
    wrapper: wrapperScript(),
    version: VERSION,
    source: SOURCE,
  }));

  const result = changed.length ? 'installed' : 'already installed, nothing to add';
  console.log(`shipwise ${VERSION}: ${result}`);
  for (const file of changed) console.log(`  + ${file}`);
  console.log(`
Your task list: ${DIR}/tasks/${user}/tasks.md

Next:
  1. In Claude Code, run /shipwise-setup to tailor the skills and CLAUDE.md to this repo.
  2. Review the diff and commit it.
  3. Try a small task: /shipwise "what to build". Test what it hands you, then tell it how it went.
  4. ./${DIR}/cli report shows runs in progress and how each skill is scoring.`);
}

/**
 * `shipwise upgrade`: updates shipwise's own files to the newest (or a given) version.
 *
 * @param {object} opts - Parsed flags.
 * @param {string} [opts.to] - The git tag to upgrade to, instead of the newest.
 * @param {boolean} [opts.force] - Overwrite files edited in the repo.
 * @param {boolean} [opts.here] - This process is already the target version (set internally).
 */
function cmdUpgrade(opts) {
  const root = findRepoRoot();
  if (git(['status', '--porcelain'], root)) {
    die(
      'the working tree has uncommitted changes. '
        + 'Commit or stash them first so the upgrade diff is easy to review.',
    );
  }

  // The wrapper is pinned to the installed version, so this process is the old one. Re-run the
  // command as the target version, whose templates are the ones to install; --here stops it
  // re-running itself again.
  if (!opts.here && !SOURCE.startsWith('local:')) {
    const target = `${MANIFEST.shipwise.source}${opts.to ? `#${opts.to}` : ''}`;
    const args = ['-y', target, 'upgrade', '--here', ...(opts.force ? ['--force'] : [])];
    const res = spawnSync('npx', args, { stdio: 'inherit', cwd: root });
    process.exit(res.status ?? 1);
  }

  const out = orDie(() => upgrade(root, {
    wrapper: wrapperScript(),
    version: VERSION,
    source: SOURCE,
    force: opts.force,
  }));

  console.log(`shipwise ${out.from} → ${out.to}`);
  for (const file of out.updated) console.log(`  ↑ ${file}`);
  for (const file of out.added) console.log(`  + ${file}`);
  for (const file of out.removed) console.log(`  - ${file}`);
  for (const file of out.edited) {
    // the CLAUDE.md entry names a section of the file, and its new version is saved on its own
    const saved = file.startsWith('CLAUDE.md') ? 'CLAUDE.md-section.md' : file;
    console.log(
      `  ! ${file}: edited in this repo, kept. New version: ${DIR}/local/upgrade/${saved}\n`
        + `      Merge it, or ask Claude: "merge the shipwise upgrade into ${file.split(' ')[0]}"`,
    );
  }
  for (const file of out.orphaned) {
    console.log(`  ? ${file}: no longer part of shipwise, but edited here, so kept`);
  }

  const changes = [out.updated, out.added, out.removed, out.edited];
  if (!changes.some((list) => list.length)) {
    console.log('  shipwise\'s files were already up to date.');
  }
  console.log(
    '  = untouched: the repo\'s skills, rubric, config, tasks, scores, packs, '
      + 'and everything else in .claude/',
  );
  console.log('Review with git diff, then commit.');
}

/**
 * `shipwise doctor`: checks the install, exiting 1 when any check fails.
 */
function cmdDoctor() {
  const root = findRepoRoot();
  const hasClaude = spawnSync('sh', ['-c', 'command -v claude'], { stdio: 'ignore' }).status === 0;

  const checks = doctor(root, { hasClaude });
  for (const [ok, what] of checks) console.log(`${ok ? '✓' : '✗'} ${what}`);

  const failed = checks.filter(([ok]) => !ok).length;
  if (failed) {
    const plural = failed > 1 ? 's' : '';
    console.log(`\n${failed} check${plural} failed.`);
  } else {
    console.log('\nAll checks passed.');
  }
  process.exit(failed ? 1 : 0);
}

// ---------------------------------------------------------------------------------------------
// Argument parsing and dispatch

/**
 * Prints the usage: the text of this file's opening JSDoc block.
 *
 * Reading it from the block keeps one copy of the usage, documenting the file and the command
 * at once.
 */
function printUsage() {
  const source = fs.readFileSync(fileURLToPath(import.meta.url), 'utf8');
  const block = source.match(/\/\*\*\n \* shipwise:[\s\S]*?\*\//)?.[0] ?? '';
  const usage = block
    .replace(/^\/\*\*\n|\*\/$/g, '')
    .replace(/^ \* ?/gm, '')
    .trim();
  console.log(usage);
}

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    force: { type: 'boolean' },
    'no-open': { type: 'boolean' },
    help: { type: 'boolean', short: 'h' },
    as: { type: 'string' },
    only: { type: 'string' },
    installed: { type: 'boolean' },
    tidy: { type: 'boolean' },
    resolve: { type: 'boolean' },
    update: { type: 'boolean' },
    to: { type: 'string' },
    here: { type: 'boolean' },
  },
});

/**
 * Each command, by the name typed after `shipwise`.
 *
 * @type {Record<string, () => void>}
 */
const COMMANDS = {
  init: () => cmdInit(values),
  import: () => cmdImport(positionals[1], values),
  skills: () => cmdSkills(values),
  override: () => cmdOverride(positionals[1], values),
  upgrade: () => cmdUpgrade(values),
  tasks: () => cmdTasks(values),
  status: () => cmdStatus(),
  report: () => cmdReport({ open: !values['no-open'] }),
  doctor: () => cmdDoctor(),
  version: () => console.log(VERSION),
};

const command = positionals[0];
if (command && Object.hasOwn(COMMANDS, command)) {
  COMMANDS[command]();
} else {
  printUsage();
  // --help asks for the usage; an unknown command gets it as an error
  process.exit(command && !values.help ? 1 : 0);
}
