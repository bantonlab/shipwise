#!/usr/bin/env node
/**
 * shipwise: workflows for Claude Code, drawn on a canvas and kept in the repo they're for.
 *
 *   npx github:bantonlab/shipwise
 *       In a repo: set it up the first time, then open the workflow editor.
 *       --port <n> picks the port; --no-open doesn't open a browser.
 *
 *   Then, in Claude Code: /shipwise-setup once, and /shipwise build <task> to run a workflow.
 *
 * Other commands:
 *   shipwise init [--restore] [--reset <name> ...]
 *       Set the repo up without opening the editor. Safe to run again: it keeps what the repo
 *       has and never re-adds a starter skill or workflow the repo deleted. --restore puts back
 *       missing ones; --reset replaces one with the starter copy.
 *   shipwise ui                  Open the editor without setting anything up.
 *   shipwise upgrade             Move the repo to the shipwise you ran: its version, /shipwise
 *                                commands and new starter skills and workflows.
 *   shipwise install             Install the version this repo uses on this machine. Changes
 *                                nothing in the repo.
 *   shipwise list                The repo's workflows.
 *   shipwise check [name]        Check the workflows (or one); exits 1 on errors.
 *   shipwise tasks               Your task list (✓ finished).
 *   shipwise skills              The repo's skills, and the packs installed on this machine.
 *   shipwise import <pack | pack:skill | owner/repo | folder> [--only a,b] [--force]
 *       Copy skills into .claude/skills/: an installed pack such as gstack or pstack, one skill
 *       of it, a GitHub repo, or a folder. Instruction files only.
 *
 * Used by /shipwise in Claude Code, which conducts a run node by node:
 *   shipwise start <workflow> [--arg key=value ...]   (the task on stdin)
 *   shipwise next <run> --node <id> [--agent-id <id>] [--exit-code <n>]
 *                 [--outcome approved|changes] [--feedback <text>]   (the reply on stdin)
 *   shipwise result <run> [--also <file> ...]   (the result on stdin)
 *   shipwise status [run]  ·  shipwise goto <run> <node>  ·  shipwise stop <run>
 *
 *   shipwise version
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import {
  currentAction, gotoNode, listFlows, listShipwiseRuns, readFlow, readRun, record, startRun, stopRun,
} from '../lib/engine.js';
import { errorMessage } from '../lib/errors.js';
import {
  CLI_PLACEHOLDER, INSTALL_DIR, installVersion, pinCli, selfSpec, specId, specLabel,
} from '../lib/cli.js';
import { FLOWS_DIR, NPX, RUNS_DIR, checkFlow } from '../lib/flow.js';
import { CONFIG_FILE, DEFAULT_TASKS, readConfig, readRawConfig } from '../lib/config.js';
import { claudeConfigDir, projectSlug } from '../lib/runs.js';
import { SKILLS_DIR, importSkills, installedSkills, repoSkills } from '../lib/skills.js';
import {
  addTask, commitTasks, duplicateTasks, findTask, listTasks, othersWithTask, userSlug, writeResult,
} from '../lib/tasks.js';
import { nextSteps, painters, styleFor, summary, wordmark } from '../lib/screen.js';
import { DEFAULT_PORT, startUi } from '../lib/ui.js';
import { WORKFLOWS_DIR, listWorkflows, readWorkflow } from '../lib/workflows.js';

const PKG = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const VERSION = JSON.parse(fs.readFileSync(path.join(PKG, 'package.json'), 'utf8')).version;
const TEMPLATES = path.join(PKG, 'templates');

/** shipwise's own commands: template file → where it goes in the repo. Init keeps them current. */
const COMMAND_FILES = {
  'SKILL.md': `${SKILLS_DIR}/shipwise/SKILL.md`,
  'commands/shipwise/skill-writing.md': `${SKILLS_DIR}/shipwise/skill-writing.md`,
  'commands/shipwise/retro.md': `${SKILLS_DIR}/shipwise/retro.md`,
  'commands/shipwise-setup/SKILL.md': `${SKILLS_DIR}/shipwise-setup/SKILL.md`,
};

/** What init adds to .gitignore: run records are local. */
const IGNORED = [`/${RUNS_DIR}/`];

/** The record of the starter skills and workflows shipwise has added. */
const INSTALLED_FILE = '.claude/shipwise/installed.json';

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
 * The root of the git repo the command runs in, or exits when there isn't one.
 *
 * SHIPWISE_ROOT names it instead. Without git, it's the nearest folder up from here that has a
 * .git.
 *
 * @returns {string} The repo root.
 */
function findRepoRoot() {
  return repoRoot() ?? die('not inside a git repository');
}

/**
 * The root of the git repo the command runs in, as findRepoRoot finds it.
 *
 * @returns {string | null} The root, or null outside a repo.
 */
function repoRoot() {
  if (process.env.SHIPWISE_ROOT) return process.env.SHIPWISE_ROOT;

  const git = spawnSync('git', ['rev-parse', '--show-toplevel'], { encoding: 'utf8' });
  if (git.status === 0) return git.stdout.trim();
  for (let dir = process.cwd(); ; dir = path.dirname(dir)) {
    if (fs.existsSync(path.join(dir, '.git'))) return dir;
    if (path.dirname(dir) === dir) return null;
  }
}

/**
 * Whether the command runs inside a git repo.
 *
 * @returns {boolean} True in a repo.
 */
function inRepo() {
  return repoRoot() !== null;
}

/**
 * Opens a file or URL in its default app, without waiting or failing when it can't.
 *
 * @param {string} target - What to open.
 */
function openInBrowser(target) {
  /** @type {Record<string, string>} */
  const openers = { darwin: 'open', win32: 'explorer' };
  try {
    spawn(openers[process.platform] ?? 'xdg-open', [target], { stdio: 'ignore', detached: true })
      .on('error', () => {})
      .unref();
  } catch {
    // printing the link is enough
  }
}

/**
 * Runs a function, turning what it throws into a clean error exit.
 *
 * @template T
 * @param {() => T} fn - The function.
 * @returns {T} What it returned.
 */
function attempt(fn) {
  try {
    return fn();
  } catch (err) {
    return die(errorMessage(err));
  }
}

// ---------------------------------------------------------------------------------------------
// init, list and check

/**
 * What init changed, by kind.
 *
 * @typedef {object} InitChanges
 * @property {boolean} installed - Whether this version was just copied to ~/.claude/shipwise/.
 * @property {string | null} pinned - The version the repo now uses, when that changed.
 * @property {boolean} localOnly - Whether the commands call a checkout on this machine.
 * @property {boolean} sampleTask - Whether the task list added has the sample task.
 * @property {string[]} commands - shipwise's own command files added.
 * @property {string[]} updatedCommands - shipwise's own command files brought up to date.
 * @property {string[]} skills - Starter skills added.
 * @property {string[]} workflows - Default workflows added, by name.
 * @property {string[]} restored - Starter skills and workflows put back by --restore or --reset.
 * @property {string[]} tasks - Task files added.
 * @property {string | null} settings - The settings file, when it was added.
 * @property {string[]} ignored - Lines added to .gitignore.
 * @property {boolean} dockerIgnored - Whether run records were added to .dockerignore.
 * @property {import('../lib/config.js').TaskSettings} taskSettings - The task settings.
 */

/**
 * The starter skills and default workflows shipwise has added to a repo, from
 * .claude/shipwise/installed.json. init never adds these again, so one the repo deleted stays
 * deleted, while ones new in a later version still arrive.
 *
 * @typedef {object} Installed
 * @property {string[]} skills - Starter skill names.
 * @property {string[]} workflows - Default workflow names.
 * @property {string | null} shipwise - The shipwise version the repo uses, as a spec
 *   (lib/cli.js); null when it doesn't record one.
 */

/**
 * The names of the starter skills or default workflows in this version.
 *
 * @param {'skills' | 'workflows'} kind - Which.
 * @returns {string[]} Their names, sorted.
 */
function starterNames(kind) {
  if (kind === 'skills') return fs.readdirSync(path.join(TEMPLATES, 'skills')).sort();
  return fs.readdirSync(path.join(TEMPLATES, 'flows'))
    .filter((file) => file.endsWith('.json'))
    .map((file) => file.replace(/\.json$/, ''))
    .sort();
}

/**
 * A list of names from a JSON value.
 *
 * @param {unknown} value - The value.
 * @returns {string[]} Its items as strings, or none when it isn't a list.
 */
function namesIn(value) {
  return Array.isArray(value) ? value.map(String) : [];
}

/**
 * What shipwise has added to the repo before.
 *
 * A repo set up before this record existed counts as having everything this version offers,
 * so a starter skill it deleted doesn't come back.
 *
 * @param {string} root - The repo root.
 * @returns {Installed} The record.
 */
function readInstalled(root) {
  const file = path.join(root, INSTALLED_FILE);
  if (fs.existsSync(file)) {
    const raw = JSON.parse(fs.readFileSync(file, 'utf8'));
    const shipwise = typeof raw.shipwise === 'string' ? raw.shipwise : null;
    return { skills: namesIn(raw.skills), workflows: namesIn(raw.workflows), shipwise };
  }

  const setUpBefore = fs.existsSync(path.join(root, COMMAND_FILES['SKILL.md']));
  if (!setUpBefore) return { skills: [], workflows: [], shipwise: null };
  return { skills: starterNames('skills'), workflows: starterNames('workflows'), shipwise: null };
}

/**
 * Writes the record of what shipwise has added, when it changed.
 *
 * @param {string} root - The repo root.
 * @param {Installed} installed - The record.
 */
function writeInstalled(root, installed) {
  const file = path.join(root, INSTALLED_FILE);
  const text = `${JSON.stringify({
    about: 'The shipwise version this repo uses, and the starter skills and workflows it has '
      + 'added. `shipwise upgrade` moves the version. `shipwise init` won\'t add these skills '
      + 'and workflows again, so deleted ones stay deleted. `init --restore` puts back missing '
      + 'ones; `init --reset <name>` replaces one with the starter copy.',
    ...(installed.shipwise ? { shipwise: installed.shipwise } : {}),
    skills: [...new Set(installed.skills)].sort(),
    workflows: [...new Set(installed.workflows)].sort(),
  }, null, 2)}\n`;
  if (fs.existsSync(file) && fs.readFileSync(file, 'utf8') === text) return;
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, text);
}

/**
 * Adds shipwise's commands, the starter skills, the default workflows and the task list, and
 * gitignores run records. Updates shipwise's own commands. A starter skill or workflow is
 * added once: never over the repo's own, and never again after the repo deletes it, unless
 * asked to restore or reset it.
 *
 * @param {string} root - The repo root.
 * @param {object} [opts] - What to put back.
 * @param {boolean} [opts.restore] - Put back every missing starter skill and workflow.
 * @param {string[]} [opts.reset] - Starter skills or workflows to replace with the starter copy.
 * @returns {InitChanges} What changed.
 */
function setUp(root, { restore = false, reset = [] } = {}) {
  /** @type {InitChanges} */
  const changes = {
    installed: false, pinned: null, localOnly: false, sampleTask: false, commands: [], updatedCommands: [], skills: [], workflows: [], restored: [], tasks: [],
    settings: null, ignored: [], dockerIgnored: false,
    taskSettings: readConfig(root).tasks,
  };
  const unknown = reset.filter((name) => {
    return !starterNames('skills').includes(name) && !starterNames('workflows').includes(name);
  });
  if (unknown.length) {
    throw new Error(`--reset takes a starter skill or workflow, not ${unknown.join(', ')}. `
      + `They are: ${[...starterNames('skills'), ...starterNames('workflows')].join(', ')}`);
  }
  const installed = readInstalled(root);
  // someone set the repo up before: this is a teammate, or a later run
  const first = !fs.existsSync(path.join(root, COMMAND_FILES['SKILL.md']));

  const pinned = pinCli(PKG, VERSION);
  changes.localOnly = pinned.spec === null && pinned.command.startsWith('node ');
  changes.installed = pinned.added;
  if (pinned.spec && pinned.spec !== installed.shipwise) changes.pinned = pinned.spec;
  installed.shipwise = pinned.spec;
  const cli = pinned.command;
  for (const [from, to] of Object.entries(COMMAND_FILES)) {
    const dest = path.join(root, to);
    // pinned, so /shipwise runs the same version as the instructions it follows
    const template = fs.readFileSync(path.join(TEMPLATES, from), 'utf8');
    const text = template.replaceAll(CLI_PLACEHOLDER, cli);
    const old = fs.existsSync(dest) ? fs.readFileSync(dest, 'utf8') : null;
    if (old === text) continue;
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    fs.writeFileSync(dest, text);
    (old === null ? changes.commands : changes.updatedCommands).push(to);
  }

  for (const kind of /** @type {const} */ (['skills', 'workflows'])) {
    for (const name of starterNames(kind)) {
      const from = kind === 'skills'
        ? path.join(TEMPLATES, 'skills', name)
        : path.join(TEMPLATES, 'flows', `${name}.json`);
      const dest = kind === 'skills'
        ? path.join(root, SKILLS_DIR, name)
        : path.join(root, FLOWS_DIR, `${name}.json`);
      const exists = fs.existsSync(dest);
      const known = installed[kind].includes(name);
      const resetting = reset.includes(name);

      // the repo's own copy, or one it deleted: leave it, unless asked
      if (!resetting && (exists || (known && !restore))) {
        installed[kind].push(name);
        continue;
      }
      if (exists) fs.rmSync(dest, { recursive: true });
      fs.mkdirSync(path.dirname(dest), { recursive: true });
      fs.cpSync(from, dest, { recursive: true });
      installed[kind].push(name);
      if (known || resetting) changes.restored.push(name);
      else changes[kind].push(name);
    }
  }
  writeInstalled(root, installed);

  setUpTasks(root, changes, first);

  const gitignore = path.join(root, '.gitignore');
  const ignored = fs.existsSync(gitignore) ? fs.readFileSync(gitignore, 'utf8') : '';
  // run records are always local; tasks too, when they aren't committed
  const { taskSettings } = changes;
  const keepLocal = taskSettings.enabled && !taskSettings.commit ? [`/${taskSettings.dir}/`] : [];
  const present = ignored.split('\n');
  changes.ignored = [...IGNORED, ...keepLocal].filter((line) => !present.includes(line));
  if (changes.ignored.length) {
    const lead = ignored && !ignored.endsWith('\n') ? '\n' : '';
    fs.appendFileSync(gitignore, `${lead}# shipwise: kept local\n${changes.ignored.join('\n')}\n`);
  }

  // run records hold task text and agents' replies: keep them out of the repo's images too, when
  // it builds any (a repo without a .dockerignore doesn't get one)
  const dockerignore = path.join(root, '.dockerignore');
  if (fs.existsSync(dockerignore)) {
    const text = fs.readFileSync(dockerignore, 'utf8');
    const has = text.split('\n').some((line) => line.trim().replace(/^\/|\/$/g, '') === RUNS_DIR);
    if (!has) {
      const lead = text && !text.endsWith('\n') ? '\n' : '';
      fs.appendFileSync(dockerignore, `${lead}# shipwise run records\n${RUNS_DIR}\n`);
      changes.dockerIgnored = true;
    }
  }

  return changes;
}

/**
 * Sets up the task folder: settings on first use (tasks/, or shp-tasks/ when the repo has a
 * tasks/ of its own), its README, and this person's tasks.md with a sample task.
 *
 * @param {string} root - The repo root.
 * @param {InitChanges} changes - Where to note what was added.
 * @param {boolean} first - Whether the repo is being set up for the first time, which adds a
 *   task list with a sample task for the person doing it.
 */
function setUpTasks(root, changes, first) {
  if (!readRawConfig(root)) {
    const taken = fs.existsSync(path.join(root, DEFAULT_TASKS.dir));
    const dir = taken ? `shp-${DEFAULT_TASKS.dir}` : DEFAULT_TASKS.dir;
    const settings = { tasks: { ...DEFAULT_TASKS, dir }, retro: true };
    fs.mkdirSync(path.dirname(path.join(root, CONFIG_FILE)), { recursive: true });
    fs.writeFileSync(path.join(root, CONFIG_FILE), `${JSON.stringify(settings, null, 2)}\n`);
    changes.settings = CONFIG_FILE;
  }
  const { tasks } = readConfig(root);
  changes.taskSettings = tasks;
  if (!tasks.enabled) return;

  const readme = path.join(root, tasks.dir, 'README.md');
  if (!fs.existsSync(readme)) {
    fs.mkdirSync(path.dirname(readme), { recursive: true });
    fs.copyFileSync(path.join(TEMPLATES, 'tasks', 'README.md'), readme);
    changes.tasks.push(`${tasks.dir}/README.md`);
  }
  const list = startTaskList(root, userSlug(root), first);
  if (list) {
    changes.tasks.push(list);
    changes.sampleTask = first;
  }
}

/**
 * Starts a person's task list when they don't have one: with the sample task for whoever sets
 * the repo up, empty for a teammate joining later.
 *
 * @param {string} root - The repo root.
 * @param {string} user - Their folder name.
 * @param {boolean} sample - Whether to include the sample task.
 * @returns {string | null} The list, relative to the repo root, when it was added.
 */
function startTaskList(root, user, sample) {
  const file = tasksPath(root, user);
  if (fs.existsSync(file)) return null;
  const template = fs.readFileSync(path.join(TEMPLATES, 'tasks', 'tasks.md'), 'utf8');
  const text = sample ? template : `${template.split(/\n## /)[0].trimEnd()}\n`;
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, text);

  return path.relative(root, file).split(path.sep).join('/');
}

/**
 * The slash commands that command files belong to.
 *
 * @param {string[]} files - Files in .claude/skills/<command>/.
 * @returns {string} The commands, such as "/shipwise, /shipwise-setup".
 */
function commandNames(files) {
  return [...new Set(files.map((file) => `/${file.split('/').at(-2)}`))].join(', ');
}

/**
 * The setup summary's lines for what changed.
 *
 * @param {InitChanges} changes - What changed.
 * @returns {import('../lib/screen.js').SummaryLine[]} One line per kind of change.
 */
function summaryLines(changes) {
  /** @type {import('../lib/screen.js').SummaryLine[]} */
  const lines = [];
  if (changes.installed) {
    lines.push({ label: 'Installed', text: `shipwise v${VERSION}, for /shipwise`, detail: `~/${INSTALL_DIR}` });
  }
  if (changes.pinned) {
    lines.push({
      label: 'Version', text: `this repo uses shipwise ${specLabel(changes.pinned)}`, detail: INSTALLED_FILE,
    });
  }
  if (changes.restored.length) {
    lines.push({ label: 'Restored', text: changes.restored.join(', '), updated: true });
  }
  if (changes.commands.length) {
    lines.push({ label: 'Commands', text: commandNames(changes.commands), detail: SKILLS_DIR });
  }
  if (changes.updatedCommands.length) {
    lines.push({
      label: 'Commands',
      text: `${commandNames(changes.updatedCommands)} updated to v${VERSION}`,
      updated: true,
    });
  }
  if (changes.skills.length) {
    const count = changes.skills.length;
    lines.push({
      label: 'Skills',
      text: `${count} starter skill${count === 1 ? '' : 's'}`,
      detail: `${SKILLS_DIR}/shp-*`,
    });
  }
  if (changes.workflows.length) {
    lines.push({ label: 'Workflows', text: changes.workflows.join(', '), detail: FLOWS_DIR });
  }
  const list = changes.tasks.find((file) => file.endsWith('/tasks.md'));
  if (list) {
    const text = changes.sampleTask ? 'your task list, with a sample task' : 'your task list';
    lines.push({ label: 'Tasks', text, detail: list });
  }
  else if (changes.tasks.length) lines.push({ label: 'Tasks', text: changes.tasks.join(', ') });
  if (changes.settings) {
    lines.push({ label: 'Settings', text: 'tasks and retro', detail: changes.settings });
  }
  if (changes.ignored.length) {
    const detail = changes.ignored.join(' ');
    lines.push({ label: '.gitignore', text: 'run records stay local', detail });
  }
  if (changes.dockerIgnored) {
    lines.push({
      label: '.dockerignore', text: 'run records stay out of images', detail: RUNS_DIR,
    });
  }

  return lines;
}

/**
 * Prints lines one after another, with a short pause between them in an interactive terminal.
 *
 * @param {string[]} lines - The lines.
 * @param {boolean} reveal - Whether to pause between them.
 * @returns {Promise<void>} Once they're all printed.
 */
async function printLines(lines, reveal) {
  for (const line of lines) {
    console.log(line);
    if (reveal) await new Promise((resolve) => setTimeout(resolve, 45));
  }
}

/**
 * Sets the repo up and shows what was done: the full welcome the first time, then the one
 * step that matters next. Later runs print only what changed.
 *
 * @param {object} opts - How to show it.
 * @param {boolean} opts.opening - Whether the page opens next (the bare command).
 * @param {boolean} [opts.restore] - Put back every missing starter skill and workflow.
 * @param {string[]} [opts.reset] - Starter skills or workflows to replace with the starter copy.
 * @returns {Promise<void>} Once it's printed.
 */
async function setUpAndShow({ opening, restore, reset }) {
  const root = findRepoRoot();
  const first = !fs.existsSync(path.join(root, COMMAND_FILES['SKILL.md']));
  const changes = setUp(root, { restore, reset });
  const lines = summaryLines(changes);
  const style = styleFor(process.stdout, process.env);
  const reveal = style.color && !process.env.CI;

  const wroteCommands = changes.commands.length + changes.updatedCommands.length > 0;
  const warning = changes.localOnly && wroteCommands
    ? `  Note: this is a shipwise checkout, so /shipwise here calls ${path.join(PKG, 'bin', 'shipwise.js')},\n`
      + '  which only exists on this machine. Before committing for a team, set the repo up with\n'
      + '  `npx github:bantonlab/shipwise upgrade`.\n'
    : null;

  if (!first) {
    if (lines.length) await printLines(summary(style, lines), false);
    else if (!opening) console.log('shipwise is already set up here; nothing changed.');
    if (warning) console.log(`\n${warning}`);
    return;
  }

  const { dim } = painters(style);
  console.log(`\n  ${wordmark(style, VERSION)}`);
  console.log(`  ${dim(`Setting up ${path.basename(root)}`)}\n`);
  await printLines(summary(style, lines), reveal);
  console.log('');
  await printLines(nextSteps(style, nextStepsFor(changes, opening)), false);
  console.log('');
  if (warning) console.log(warning);
}

/**
 * What to do after setting up: /shipwise-setup now, then the optional steps.
 *
 * @param {InitChanges} changes - What was set up.
 * @param {boolean} opening - Whether the page is about to open.
 * @returns {{ command: string, why: string, later: import('../lib/screen.js').Step[] }} The
 *   steps.
 */
function nextStepsFor(changes, opening) {
  const { taskSettings } = changes;
  const list = changes.tasks.find((file) => file.endsWith('/tasks.md'));
  const ui = NPX.replace(' -y', '');
  const shared = taskSettings.enabled && taskSettings.commit ? ` ${taskSettings.dir}` : '';

  /** @type {import('../lib/screen.js').Step[]} */
  const later = [];
  if (list) later.push({ command: '/shipwise build 1', why: `run the sample task in ${list}` });
  else later.push({ command: '/shipwise build <task>', why: 'run a workflow on a task' });
  if (!opening) later.push({ command: ui, why: 'design workflows on the canvas' });
  later.push({
    command: `git add .claude${shared} .gitignore`,
    why: 'then commit, to share it with your team',
  });

  return {
    command: '/shipwise-setup',
    why: 'It tailors the starter skills to this repo. Once, a few minutes.',
    later,
  };
}

/**
 * `shipwise init`: sets the repo up, without opening the page.
 *
 * @param {object} [opts] - What to put back.
 * @param {boolean} [opts.restore] - Put back every missing starter skill and workflow.
 * @param {string[]} [opts.reset] - Starter skills or workflows to replace with the starter copy.
 * @returns {Promise<void>} Once it's done.
 */
function cmdInit(opts = {}) {
  return setUpAndShow({ opening: false, ...opts });
}

/**
 * `shipwise upgrade`: moves the repo to the shipwise that's running. Never handed off, so the
 * version it records is this one.
 *
 * @returns {Promise<void>} Once it's printed.
 */
async function cmdUpgrade() {
  await setUpAndShow({ opening: false });
}

/**
 * `shipwise install`: installs the version the repo records on this machine. Changes nothing
 * in the repo. /shipwise runs it when the repo's version isn't here yet.
 */
function cmdInstall() {
  const root = findRepoRoot();
  const spec = readInstalled(root).shipwise;
  if (!spec) {
    die("this repo doesn't record a shipwise version yet. "
      + '`npx github:bantonlab/shipwise upgrade` records the latest one.');
  }
  const { path: script, added } = attempt(() => installVersion(spec));
  const where = path.dirname(path.dirname(script)).replace(os.homedir(), '~');
  console.log(`shipwise ${specLabel(spec)} ${added ? 'installed' : 'is installed'} in ${where}.`);
}

/**
 * `shipwise` alone: sets the repo up the first time, keeps shipwise's own commands current,
 * and opens the page.
 */
async function cmdDefault() {
  await setUpAndShow({ opening: true });
  await cmdUi({ port: values.port, open: !values['no-open'] });
}

/**
 * `shipwise list`: the workflows, and any plain workflow scripts.
 */
function cmdList() {
  const root = findRepoRoot();
  const flows = listFlows(root);
  const scripts = listWorkflows(root);
  if (!flows.length && !scripts.length) console.log('No workflows yet: shipwise init adds some.');

  for (const flow of flows) {
    console.log(`${flow.name}${flow.errors ? '  (has errors)' : ''}`);
    if (flow.description) console.log(`    ${flow.description}`);
  }
  if (scripts.length) console.log(`\nWorkflow scripts in ${WORKFLOWS_DIR}/:`);
  for (const script of scripts) console.log(`  ${script.file}${script.errors ? '  (has errors)' : ''}`);
}

/**
 * `shipwise check`: checks every workflow and script, or one, and exits 1 when any has errors.
 *
 * @param {string | undefined} only - A workflow name or script file to check alone.
 */
function cmdCheck(only) {
  const root = findRepoRoot();
  const flows = listFlows(root).map((flow) => flow.name).filter((name) => !only || name === only);
  const scripts = listWorkflows(root).map((each) => each.file).filter((file) => !only || file === only);
  if (only && !flows.length && !scripts.length) die(`no workflow named ${only}`);

  let failed = false;
  /**
   * Prints one result.
   *
   * @param {string} name - What was checked.
   * @param {string[]} errors - Its errors.
   * @param {string[]} warnings - Its warnings.
   */
  const report = (name, errors, warnings) => {
    console.log(`${errors.length ? '✗' : '✓'} ${name}`);
    for (const error of errors) console.log(`    error: ${error}`);
    for (const warning of warnings) console.log(`    warning: ${warning}`);
    failed ||= errors.length > 0;
  };

  for (const name of flows) {
    try {
      const { errors, warnings } = checkFlow(readFlow(root, name));
      report(name, errors, warnings);
    } catch (err) {
      report(name, [errorMessage(err)], []);
    }
  }
  for (const file of scripts) {
    const { check } = readWorkflow(root, file);
    report(file, check.errors, check.warnings);
  }
  if (!flows.length && !scripts.length) console.log('No workflows yet.');
  if (failed) process.exit(1);
}

// ---------------------------------------------------------------------------------------------
// Runs, for the /shipwise conductor

/**
 * Prints an action for the conductor, as JSON.
 *
 * @param {{ run: import('../lib/engine.js').Run, action: import('../lib/engine.js').Action }} state -
 *   The run and its action.
 */
function printAction(state) {
  const { run, action } = state;
  console.log(JSON.stringify({ run: run.id, status: run.status, action }, null, 2));
}

/**
 * Standard input, when something was piped in.
 *
 * @returns {string} The text, or '' at a terminal.
 */
function readStdin() {
  if (process.stdin.isTTY) return '';
  try {
    return fs.readFileSync(0, 'utf8');
  } catch {
    return '';
  }
}

/**
 * `shipwise start`: starts a run and prints its first action.
 *
 * @param {string | undefined} name - The workflow.
 * @param {{ task?: string, 'task-file'?: string, arg?: string[] }} opts - Parsed flags. Without
 *   --task or --task-file, the task comes from standard input.
 */
function cmdStart(name, opts) {
  if (!name) die('start takes a workflow name: shipwise start build --task "…"');
  const root = findRepoRoot();
  let task = opts.task ?? '';
  if (opts['task-file']) task = attempt(() => fs.readFileSync(String(opts['task-file']), 'utf8'));
  if (!task) task = readStdin();
  const { text, taskRef } = taskFor(root, task.trim());

  /** @type {Record<string, string>} */
  const args = {};
  for (const pair of opts.arg ?? []) {
    const at = pair.indexOf('=');
    if (at < 1) die(`--arg takes key=value, not "${pair}"`);
    args[pair.slice(0, at)] = pair.slice(at + 1);
  }

  printAction(attempt(() => startRun(root, name, {
    task: text,
    args,
    session: process.env.CLAUDE_CODE_SESSION_ID ?? '',
    taskRef,
  })));
}

/**
 * The task a run works on. With tasks on, every run is a task in your task list: a number
 * picks that task, nothing picks your newest unfinished one, and anything else is added as a
 * new task. With tasks off, it's the text as given.
 *
 * @param {string} root - The repo root.
 * @param {string} given - What was given: a number, nothing, or the task itself.
 * @returns {{ text: string, taskRef?: import('../lib/tasks.js').TaskRef }} The task.
 */
function taskFor(root, given) {
  if (!readConfig(root).tasks.enabled) return { text: given };
  const user = userSlug(root);
  startTaskList(root, user, false);
  const number = given.match(/^(?:task\s*)?#?(\d+)$/i)?.[1];

  let found;
  if (number !== undefined) found = findTask(root, user, Number(number));
  else if (given) found = addTask(root, user, given);
  else found = findTask(root, user);

  if (!found) {
    const file = path.relative(root, tasksPath(root, user));
    if (number === undefined) die(`no unfinished task in ${file}: add one at the top, or give the task`);
    const others = othersWithTask(root, user, Number(number));
    const hint = others.length
      ? `. Task ${number} in ${others.join(' and in ')} is someone else's; to take it on, give `
        + `the task as \`${others[0]} task ${number}\``
      : '';
    die(`no Task ${number} in ${file} or its archive${hint}`);
  }

  return { text: found.text, taskRef: found.ref };
}

/**
 * A person's tasks.md, for messages.
 *
 * @param {string} root - The repo root.
 * @param {string} user - Their folder name.
 * @returns {string} Its path.
 */
function tasksPath(root, user) {
  return path.join(root, readConfig(root).tasks.dir, user, 'tasks.md');
}

/**
 * `shipwise result`: writes a finished run's result under its task, archives older finished
 * tasks, and commits the task folder unless the settings say not to.
 *
 * @param {string | undefined} runId - The run.
 * @param {string[]} also - Other files to commit with it: the retro's edits.
 */
function cmdResult(runId, also) {
  if (!runId) die('result takes a run: shipwise result <run> <<< "what was done"');
  const root = findRepoRoot();
  const run = attempt(() => readRun(root, runId));
  if (!run.taskRef) die(`${runId} doesn't run a task from the task list`);
  const result = readStdin().trim();
  if (!result) die('the result goes on standard input');

  const ref = run.taskRef;
  const { archived } = attempt(() => writeResult(root, ref, result));
  console.log(`Wrote the result of Task ${ref.number} in ${ref.file}.`);
  if (archived.length) console.log(`Archived Task ${archived.join(', Task ')}.`);

  if (!readConfig(root).tasks.commit) return;
  const title = findTask(root, ref.user, ref.number)?.text.split('\n')[0].replace(/^##\s*/, '') ?? `Task ${ref.number}`;
  const extra = also.map((file) => {
    const rel = path.relative(root, path.resolve(file));
    if (!rel || rel.startsWith('..') || path.isAbsolute(rel)) die(`--also takes files in this repo, not ${file}`);
    return rel.split(path.sep).join('/');
  });
  const commit = commitTasks(root, ref, `${title}\n\nResult: ${result.split('\n')[0]}`, extra);
  const what = [`${path.posix.dirname(ref.file)}/`, ...extra].join(', ');
  console.log(commit.ok ? `Committed ${what}.` : `Didn't commit: ${commit.output}`);
}

/**
 * `shipwise tasks`: your tasks, newest first, numbering new ones.
 */
function cmdTasks() {
  const root = findRepoRoot();
  if (!readConfig(root).tasks.enabled) die('tasks are off in .claude/shipwise/config.json');
  const user = userSlug(root);
  findTask(root, user, -1); // numbers new tasks
  const list = listTasks(root, user);
  console.log(`${path.relative(root, tasksPath(root, user))}${list.length ? '' : ': no tasks yet'}`);
  for (const task of list) console.log(`${task.result === null ? ' ' : '✓'} Task ${task.number}: ${task.title}`);
  for (const number of duplicateTasks(root, user)) console.log(`warning: Task ${number} is used more than once`);
}

/**
 * `shipwise next`: records the current node's result and prints the next action.
 *
 * @param {string | undefined} runId - The run.
 * @param {Record<string, any>} opts - Parsed flags.
 */
function cmdNext(runId, opts) {
  if (!runId || !opts.node) die('next takes a run and --node: shipwise next <run> --node <id>');
  const root = findRepoRoot();
  const exitCode = opts['exit-code'] === undefined ? undefined : Number(opts['exit-code']);

  printAction(attempt(() => record(root, runId, {
    node: opts.node,
    reply: readStdin(),
    agentId: opts['agent-id'],
    exitCode,
    outcome: opts.outcome,
    feedback: opts.feedback,
  })));
}

/**
 * `shipwise status`: a run's current action, or the recent runs.
 *
 * @param {string | undefined} runId - The run.
 */
function cmdStatus(runId) {
  const root = findRepoRoot();
  if (runId) {
    printAction(attempt(() => currentAction(root, runId)));
    return;
  }

  const runs = listShipwiseRuns(root).slice(0, 10);
  if (!runs.length) console.log('No runs yet.');
  for (const run of runs) {
    console.log(`${run.id}  ${run.status.padEnd(8)} at ${run.current ?? '-'}  ${run.task.split('\n')[0].slice(0, 60)}`);
  }
}

// ---------------------------------------------------------------------------------------------
// Skills

/**
 * `shipwise import`: copies skills into the repo's .claude/skills/.
 *
 * @param {string | undefined} ref - What to import.
 * @param {object} opts - Parsed flags.
 * @param {string} [opts.only] - Comma-separated skill names to take from the pack.
 * @param {boolean} [opts.force] - Replace skills the repo already has.
 */
function cmdImport(ref, opts) {
  if (!ref) die('import takes a pack (gstack), pack:skill, owner/repo or a folder');
  const root = findRepoRoot();
  const only = opts.only?.split(',').map((name) => name.trim()).filter(Boolean);
  const result = attempt(() => importSkills(root, ref, { only, force: opts.force }));

  for (const name of result.imported) console.log(`+ ${SKILLS_DIR}/${name}/`);
  if (result.kept.length) {
    console.log(`Kept the repo's own ${result.kept.join(', ')} (--force replaces them).`);
  }
  if (result.skipped.length) console.log(`Left out:\n  ${result.skipped.join('\n  ')}`);
  if (result.imported.length) {
    console.log('\nWorkflow agents can now follow them: pick one on a node in the canvas.'
      + '\nCommit them so teammates get them, and tailor them to this repo in place.');
  }
}

/**
 * `shipwise skills`: the repo's skills, then the packs installed on this machine.
 */
function cmdSkills() {
  const root = findRepoRoot();
  const own = repoSkills(root);
  console.log(`In this repo (${SKILLS_DIR}/), for workflows to use:`);
  for (const skill of own) console.log(`  ${skill.name}`);
  if (!own.length) console.log('  none yet: shipwise init adds starters');

  /** @type {Map<string, string[]>} */
  const packs = new Map();
  for (const skill of installedSkills()) {
    packs.set(skill.pack, [...(packs.get(skill.pack) ?? []), skill.name]);
  }
  console.log('\nInstalled on this machine (shipwise import <pack> copies them in):');
  for (const [pack, names] of packs) console.log(`  ${pack}: ${names.join(', ')}`);
  if (!packs.size) console.log('  none');
}

// ---------------------------------------------------------------------------------------------
// ui

/**
 * `shipwise ui`: serves the workflow canvas, runs and sessions until stopped.
 *
 * @param {object} opts - Parsed flags.
 * @param {string} [opts.port] - The port to use.
 * @param {boolean} opts.open - Open the page in a browser.
 */
async function cmdUi(opts) {
  const root = findRepoRoot();
  const port = opts.port ? Number(opts.port) : DEFAULT_PORT;
  if (!Number.isInteger(port) || port < 0 || port > 65535) {
    die('--port takes a port number (0 for any free one)');
  }

  const ui = await startUi({
    root,
    projectDir: path.join(claudeConfigDir(), 'projects', projectSlug(root)),
    port,
    version: VERSION,
  }).catch((err) => die(`couldn't start on port ${port}: ${errorMessage(err)} (try --port)`));

  console.log(`shipwise ui: ${ui.url}\nCtrl+C stops it.`);
  if (opts.open) openInBrowser(ui.url);
  for (const signal of ['SIGINT', 'SIGTERM']) {
    process.on(signal, () => ui.close().then(() => process.exit(0)));
  }
}

// ---------------------------------------------------------------------------------------------
// Dispatch

/**
 * Prints the usage: the text of this file's opening JSDoc block.
 */
function printUsage() {
  const source = fs.readFileSync(fileURLToPath(import.meta.url), 'utf8');
  const block = source.match(/\/\*\*\n \* shipwise:[\s\S]*?\*\//)?.[0] ?? '';
  console.log(block.replace(/^\/\*\*\n|\*\/$/g, '').replace(/^ \* ?/gm, '').trim());
}

/**
 * Hands the command to the version the repo records, when that's not the one running: the
 * npx command runs the latest, and the repo stays on its own version until `upgrade`. A
 * checkout never hands off, so it can be tried on any repo. `upgrade` and `install` run here.
 *
 * @param {string[]} argv - The arguments, as typed.
 */
function handOff(argv) {
  const command = argv[0]?.startsWith('-') ? undefined : argv[0];
  if (command === 'upgrade' || command === 'install') return;
  const self = selfSpec(PKG, VERSION);
  if (!self) return;
  const root = repoRoot();
  if (!root) return;
  const recorded = readInstalled(root).shipwise;
  if (!recorded || recorded === self || !specId(recorded)) return;

  if (!command || command === 'ui' || command === 'init') {
    console.error(`shipwise: this repo uses shipwise ${specLabel(recorded)}. `
      + `\`npx github:bantonlab/shipwise upgrade\` moves it to the one you ran (${specLabel(self)}).`);
  }
  const { path: script } = attempt(() => installVersion(recorded));
  const child = spawnSync(process.execPath, [script, ...argv], { stdio: 'inherit' });
  process.exit(child.status ?? 1);
}

handOff(process.argv.slice(2));

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    help: { type: 'boolean', short: 'h' },
    'no-open': { type: 'boolean' },
    port: { type: 'string' },
    only: { type: 'string' },
    force: { type: 'boolean' },
    task: { type: 'string' },
    'task-file': { type: 'string' },
    also: { type: 'string', multiple: true },
    restore: { type: 'boolean' },
    reset: { type: 'string', multiple: true },
    arg: { type: 'string', multiple: true },
    node: { type: 'string' },
    'agent-id': { type: 'string' },
    'exit-code': { type: 'string' },
    outcome: { type: 'string' },
    feedback: { type: 'string' },
  },
});

/**
 * Each command, by the name typed after `shipwise`.
 *
 * @type {Record<string, () => void>}
 */
const COMMANDS = {
  init: () => cmdInit({ restore: values.restore, reset: values.reset ?? [] }),
  upgrade: () => cmdUpgrade(),
  install: () => cmdInstall(),
  list: () => cmdList(),
  check: () => cmdCheck(positionals[1]),
  import: () => cmdImport(positionals[1], { only: values.only, force: values.force }),
  skills: () => cmdSkills(),
  start: () => cmdStart(positionals[1], values),
  next: () => cmdNext(positionals[1], values),
  status: () => cmdStatus(positionals[1]),
  result: () => cmdResult(positionals[1], values.also ?? []),
  tasks: () => cmdTasks(),
  goto: () => printAction(attempt(() => gotoNode(findRepoRoot(), positionals[1] ?? '', positionals[2] ?? ''))),
  stop: () => {
    const run = attempt(() => stopRun(findRepoRoot(), positionals[1] ?? ''));
    console.log(`${run.id} stopped.`);
  },
  ui: () => {
    cmdUi({ port: values.port, open: !values['no-open'] });
  },
  version: () => console.log(VERSION),
};

const command = positionals[0];
if (command && Object.hasOwn(COMMANDS, command)) {
  Promise.resolve().then(COMMANDS[command]).catch((err) => die(errorMessage(err)));
} else if (!command && !values.help && inRepo()) {
  cmdDefault().catch((err) => die(errorMessage(err)));
} else {
  printUsage();
  process.exit(command && !values.help ? 1 : 0);
}
