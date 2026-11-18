#!/usr/bin/env node
/**
 * shipwise: installs /shipwise, /shipwise-retro and /shipwise-setup into a repo, and reports on their runs.
 *
 *   shipwise init [--force]          add shipwise to this repo (the 3 commands, agents, Stop hook, starter skills,
 *                                    rubric and CLAUDE.md section). Nothing is committed.
 *   shipwise upgrade [--to <tag>] [--force]
 *                                    update shipwise's own files to the newest (or a given) version. Files edited
 *                                    in the repo are kept, with the new version in shipwise/local/upgrade/ to merge.
 *                                    The repo's skills, rubric, tasks and scores are never touched.
 *   shipwise skills [--installed | --resolve | --update]
 *                                    the skills /shipwise can use and where each is read from. --installed lists
 *                                    skills on this machine by pack; --update refetches packs from GitHub.
 *   shipwise override <name | pack:name> [--force]
 *                                    copy a skill from outside the repo (gstack, pstack, …) into shipwise/skills/
 *                                    so it can be changed for this repo. The copy then wins over the original.
 *   shipwise import <pack | pack:skill | owner/repo | URL | path> [--as <pack>] [--only a,b]
 *                                    record a pack in shipwise/packs.json so every teammate's /shipwise can use
 *                                    it, fetched from GitHub when it isn't installed. Installed skills are used
 *                                    without importing.
 *   shipwise tasks [--tidy]          your tasks; --tidy numbers new ones and archives finished ones
 *   shipwise status                  runs in progress, accuracy and recent scores
 *   shipwise report [--no-open]      write shipwise/local/report.html and open it
 *   shipwise doctor                  check the install
 *   shipwise version
 *
 * The work itself happens in Claude Code: /shipwise-setup once, then /shipwise and /shipwise-retro.
 */
import fs from 'node:fs';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { PKG, doctor, install, upgrade } from '../lib/install.js';
import { renderReport } from '../lib/report.js';
import { declarePack, fetchPack, installedSkills, overrideSkill, readPacks, resolveSkills } from '../lib/skills.js';
import { duplicateTasks, listTasks, tidyTasks } from '../lib/tasks.js';
import { DIR, accuracy, git, listRuns, overall, readRubric, readScores, repoRoot, userSlug } from '../lib/runs.js';

const MANIFEST = JSON.parse(fs.readFileSync(path.join(PKG, 'package.json'), 'utf8'));
const VERSION = MANIFEST.version;
/** Where the repo's wrapper fetches shipwise from: a pinned git tag, or this checkout when developing locally. */
const SOURCE = process.env.SHIPWISE_SOURCE
  ?? (fs.existsSync(path.join(PKG, '.git')) ? `local:${PKG}` : `${MANIFEST.shipwise.source}#v${VERSION}`);

/** @param {string} msg @returns {never} */
function die(msg) {
  console.error(`shipwise: ${msg}`);
  process.exit(1);
}

function root() {
  return repoRoot(process.cwd()) ?? die('not inside a git repository');
}

/** The committed shipwise/cli wrapper. SHIPWISE_HOME=<checkout> runs a local copy. */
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

/** @param {{ force?: boolean }} opts */
function cmdInit(opts) {
  const r = root();
  if (git(['status', '--porcelain'], r) && !opts.force) {
    die('the working tree has uncommitted changes. Commit or stash them first so the install diff is easy to review (or pass --force).');
  }
  const user = userSlug(r);
  let changed;
  try {
    changed = install(r, { user, wrapper: wrapperScript(), version: VERSION, source: SOURCE });
  } catch (e) {
    die(/** @type {Error} */ (e).message);
  }
  console.log(`shipwise ${VERSION}: ${changed.length ? 'installed' : 'already installed, nothing to add'}`);
  for (const c of changed) console.log(`  + ${c}`);
  console.log(`
Your task list: ${DIR}/tasks/${user}/tasks.md

Next:
  1. In Claude Code, run /shipwise-setup to tailor the skills and CLAUDE.md to this repo.
  2. Review the diff and commit it.
  3. Try a small task: /shipwise "what to build". Test what it hands you, then tell it how it went.
  4. ./${DIR}/cli report shows runs in progress and how each skill is scoring.`);
}

function cmdStatus() {
  const r = root();
  const runs = listRuns(r);
  if (!runs.length) console.log('No runs in progress.');
  for (const run of runs) {
    const what = { running: 'running', waiting: 'NEEDS YOUR ANSWER', review: 'READY FOR YOU TO TEST' }[run.status ?? ''] ?? run.status;
    console.log(`Task ${run.task} (${run.user}): ${what}, stage ${run.stage ?? '?'}${run.title ? ` · ${run.title}` : ''}${run.note ? `\n    ${run.note}` : ''}`);
  }
  const all = readScores(r);
  if (!all.length) return;
  const f = (/** @type {number | null} */ v) => (v === null ? '-' : String(Math.round(v * 10) / 10));
  const pct = (/** @type {number | null} */ v) => (v === null ? '-' : `${Math.round(v * 100)}%`);
  const a = accuracy(all);
  console.log(`\nLast ${a.retros} retros: first-pass yield ${pct(a.yield)} · escapes per task ${f(a.escapes)} · self-score gap ${f(a.gap)} pts · review precision ${pct(a.precision)} · review recall ${pct(a.recall)}`);
  console.log('Recent retros (you / self-score):');
  for (const s of all.slice(-5).reverse()) {
    console.log(`  ${s.date}  Task ${s.task ?? '?'}  ${f(overall(s, 'user'))} / ${f(overall(s, 'ai'))}${s.note ? `  ${s.note}` : ''}`);
  }
}

/** @param {{ 'no-open'?: boolean }} opts */
function cmdReport(opts) {
  const r = root();
  const scores = readScores(r);
  const html = renderReport({ repo: path.basename(r), runs: listRuns(r), scores, rubric: readRubric(r, scores), skills: resolveSkills(r, { fetch: false }).skills, generated: new Date() });
  const out = path.join(r, DIR, 'local', 'report.html');
  fs.mkdirSync(path.dirname(out), { recursive: true });
  fs.writeFileSync(out, html);
  console.log(path.relative(process.cwd(), out) || out);
  if (!opts['no-open']) openFile(out);
}

/** @param {string} file */
function openFile(file) {
  const cmd = process.platform === 'darwin' ? 'open' : process.platform === 'win32' ? 'explorer' : 'xdg-open';
  try {
    spawn(cmd, [file], { stdio: 'ignore', detached: true }).on('error', () => {}).unref();
  } catch {
    // printing the path is enough
  }
}

/** @param {string | undefined} ref @param {{ as?: string, only?: string }} opts */
function cmdImport(ref, opts) {
  if (!ref) die('say which pack: an installed pack (gstack), pack:skill, owner/repo, a URL or a path');
  const r = root();
  if (opts.as && !/^[a-z0-9][a-z0-9._-]*$/.test(opts.as)) die('--as takes lowercase letters, digits, ".", "_" and "-"');
  const only = opts.only ? opts.only.split(',').map((s) => s.trim()).filter(Boolean) : undefined;
  let res;
  try {
    res = declarePack(r, ref, { as: opts.as, only });
  } catch (e) {
    die(/** @type {Error} */ (e).message);
  }
  const which = res.all ? `all of its skills${res.skills.length ? ` (${res.skills.length})` : ''}` : res.skills.join(', ');
  console.log(`${res.pack}: ${which}, from ${res.source}. Recorded in ${DIR}/packs.json.`);
  if (res.installed) console.log(`It's installed here, so /shipwise already used it. Recording it means teammates get it too.`);
  if (res.source.startsWith('plugin:')) console.log(`Teammates need the ${res.pack} plugin installed; ./shipwise/cli doctor tells them.`);
  else if (!res.installed) console.log(`Teammates without it installed get it fetched into ${DIR}/local/packs/ (instruction files only).`);
  console.log('Nothing was copied into the repo. To change one of its skills for this repo: ./shipwise/cli override <name>');
}

/** @param {string | undefined} ref @param {{ force?: boolean }} opts */
function cmdOverride(ref, opts) {
  if (!ref) die('say which skill: a name, or pack:name');
  const r = root();
  let res;
  try {
    res = overrideSkill(r, ref, { force: opts.force });
  } catch (e) {
    die(/** @type {Error} */ (e).message);
  }
  const rel = path.relative(r, res.dir);
  if (res.kept) {
    console.log(`${rel}/ already overrides ${res.pack}'s ${res.name}; kept it. --force recopies the original, replacing the repo's edits.`);
    return;
  }
  console.log(`${rel}/ now overrides ${res.pack}'s ${res.name} in shipwise runs. The original is unchanged.`);
  if (res.skipped.length) console.log(`Not copied (only instruction files are): ${res.skipped.slice(0, 5).join(', ')}${res.skipped.length > 5 ? ` and ${res.skipped.length - 5} more` : ''}`);
}

/** @param {{ installed?: boolean, resolve?: boolean, update?: boolean }} opts */
function cmdSkills(opts) {
  if (opts.installed) {
    const all = installedSkills({ catalog: true });
    if (!all.length) console.log('No skills on this machine outside the repo.');
    let pack = '';
    for (const s of all) {
      if (s.pack !== pack) {
        const catalog = all.filter((x) => x.pack === s.pack).every((x) => x.where === 'catalog');
        console.log(`${pack ? '\n' : ''}${(pack = s.pack)}${catalog ? '  (in a marketplace, not installed)' : ''}`);
      }
      console.log(`  ${s.name}`);
    }
    return;
  }
  const r = root();
  if (opts.update) {
    for (const [pack, e] of Object.entries(readPacks(r))) {
      if (!/^(github:|https:|file:)|^[\w.-]+\/[\w.-]+$/.test(e.source)) continue;
      try {
        console.log(`${pack}: fetched ${fetchPack(r, pack, e.source).length} skills from ${e.source}`);
      } catch (err) {
        console.error(`${pack}: ${/** @type {Error} */ (err).message}`);
      }
    }
  }
  const { skills, missing } = resolveSkills(r, { fetch: !!opts.resolve });
  if (opts.resolve) {
    // for /shipwise: one line per usable skill
    const shown = (/** @type {string} */ d) => (path.relative(r, d).startsWith('..') ? d : path.relative(r, d));
    for (const s of skills) console.log(`${s.id}\t${shown(s.dir)}/SKILL.md\t${s.kind}${s.pack ? `:${s.pack}` : ''}\t${s.description}`);
    for (const m of missing) console.error(`missing: ${m}`);
    return;
  }
  const own = skills.filter((s) => s.kind === 'repo');
  const overrides = skills.filter((s) => s.kind === 'override');
  const orig = skills.filter((s) => s.kind === 'original');
  console.log(`The repo's own (${DIR}/skills/):\n  ${own.map((s) => s.id).join(', ') || 'none'}`);
  console.log(`\nOverrides (${DIR}/skills/, used instead of the original):${overrides.length ? '' : ' none'}`);
  for (const s of overrides) {
    const up = { same: 'original unchanged', changed: 'ORIGINAL HAS CHANGED since the copy', gone: 'original not found here' }[s.upstream ?? 'gone'];
    console.log(`  ${s.id.padEnd(24)} ${s.pack} · ${s.edited ? 'edited here' : 'not edited yet'} · ${up}`);
  }
  console.log(`\nUsed as they are, from outside ${DIR}/skills/:${orig.length ? '' : ' none'}`);
  const byPack = new Map();
  for (const s of orig) byPack.set(`${s.pack} (${s.where})`, [...(byPack.get(`${s.pack} (${s.where})`) ?? []), s.id]);
  for (const [k, ids] of byPack) console.log(`  ${k}: ${ids.join(', ')}`);
  for (const m of missing) console.log(`\n! missing: ${m}`);
}

/** @param {{ to?: string, force?: boolean, here?: boolean }} opts */
function cmdUpgrade(opts) {
  const r = root();
  if (git(['status', '--porcelain'], r)) die('the working tree has uncommitted changes. Commit or stash them first so the upgrade diff is easy to review.');
  // Run the version being upgraded to: the wrapper is pinned to the installed one.
  if (!opts.here && !SOURCE.startsWith('local:')) {
    const target = `${MANIFEST.shipwise.source}${opts.to ? `#${opts.to}` : ''}`;
    const args = ['-y', target, 'upgrade', '--here', ...(opts.force ? ['--force'] : [])];
    const res = spawnSync('npx', args, { stdio: 'inherit', cwd: r });
    process.exit(res.status ?? 1);
  }
  let out;
  try {
    out = upgrade(r, { wrapper: wrapperScript(), version: VERSION, source: SOURCE, force: opts.force });
  } catch (e) {
    die(/** @type {Error} */ (e).message);
  }
  console.log(`shipwise ${out.from} → ${out.to}`);
  for (const f of out.updated) console.log(`  ↑ ${f}`);
  for (const f of out.added) console.log(`  + ${f}`);
  for (const f of out.removed) console.log(`  - ${f}`);
  for (const f of out.edited) console.log(`  ! ${f}: edited in this repo, kept. New version: ${DIR}/local/upgrade/${f.startsWith('CLAUDE.md') ? 'CLAUDE.md-section.md' : f}\n      Merge it, or ask Claude: "merge the shipwise upgrade into ${f.split(' ')[0]}"`);
  for (const f of out.orphaned) console.log(`  ? ${f}: no longer part of shipwise, but edited here, so kept`);
  if (![out.updated, out.added, out.removed, out.edited].some((l) => l.length)) console.log('  shipwise\'s files were already up to date.');
  console.log('  = untouched: the repo\'s skills, rubric, config, tasks, scores, packs, and everything else in .claude/');
  console.log('Review with git diff, then commit.');
}

/** @param {{ tidy?: boolean }} opts */
function cmdTasks(opts) {
  const r = root();
  const user = userSlug(r);
  if (opts.tidy) {
    const { numbered, archived } = tidyTasks(r, user);
    if (numbered.length) console.log(`Numbered: ${numbered.map((n) => `Task ${n}`).join(', ')}`);
    if (archived.length) console.log(`Archived: ${archived.map((n) => `Task ${n}`).join(', ')} (${DIR}/tasks/${user}/archive/)`);
    if (!numbered.length && !archived.length) console.log('Nothing to tidy.');
  }
  for (const d of duplicateTasks(r, user)) console.error(`! Task ${d.number} is used more than once (${d.files.join(', ')}). Renumber one.`);
  if (opts.tidy) return;
  const tasks = listTasks(r, user);
  if (!tasks.length) console.log(`No tasks in ${DIR}/tasks/${user}/tasks.md`);
  for (const t of tasks) console.log(`${t.result ? '✓' : '·'} Task ${t.number ?? '?'}${t.title ? `: ${t.title}` : ''}`);
}

function cmdDoctor() {
  const r = root();
  const hasClaude = spawnSync('sh', ['-c', 'command -v claude'], { stdio: 'ignore' }).status === 0;
  const checks = doctor(r, { hasClaude });
  for (const [ok, what] of checks) console.log(`${ok ? '✓' : '✗'} ${what}`);
  const failed = checks.filter(([ok]) => !ok).length;
  console.log(failed ? `\n${failed} check${failed > 1 ? 's' : ''} failed.` : '\nAll checks passed.');
  process.exit(failed ? 1 : 0);
}

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    force: { type: 'boolean' }, 'no-open': { type: 'boolean' }, help: { type: 'boolean', short: 'h' },
    as: { type: 'string' }, only: { type: 'string' }, installed: { type: 'boolean' }, tidy: { type: 'boolean' },
    resolve: { type: 'boolean' }, update: { type: 'boolean' }, to: { type: 'string' }, here: { type: 'boolean' },
  },
});

switch (positionals[0]) {
  case 'init': cmdInit(values); break;
  case 'import': cmdImport(positionals[1], values); break;
  case 'skills': cmdSkills(values); break;
  case 'override': cmdOverride(positionals[1], values); break;
  case 'upgrade': cmdUpgrade(values); break;
  case 'tasks': cmdTasks(values); break;
  case 'status': cmdStatus(); break;
  case 'report': cmdReport(values); break;
  case 'doctor': cmdDoctor(); break;
  case 'version': console.log(VERSION); break;
  default: {
    const usage = fs.readFileSync(fileURLToPath(import.meta.url), 'utf8').match(/\/\*\*\n \* shipwise:[\s\S]*?\*\//)?.[0] ?? '';
    console.log(usage.replace(/^\/\*\*\n|\*\/$/g, '').replace(/^ \* ?/gm, '').trim());
    process.exit(positionals[0] && !values.help ? 1 : 0);
  }
}
