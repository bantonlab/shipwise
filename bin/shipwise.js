#!/usr/bin/env node
/**
 * shipwise: workflows for Claude Code, drawn on a canvas and kept in the repo they're for.
 *
 *   shipwise [--port <n>] [--no-open] [--docker]
 *       In a repo: set it up the first time (as init does), then open the page.
 *
 *   shipwise init
 *       Add to this repo: the /shipwise command, which runs a workflow on a task in Claude Code
 *       (/shipwise build <task>), /shipwise-setup, starter skills in .claude/skills/, and default
 *       workflows in .claude/shipwise/workflows/. Keeps what the repo already has; updates
 *       shipwise's own two commands. Gitignores run records.
 *
 *   shipwise ui [--port <n>] [--no-open] [--docker]
 *       Open the canvas, runs and sessions, on 127.0.0.1 behind a one-time link. --docker runs
 *       it in a container that can write only the workflow folders.
 *
 *   shipwise import <pack | pack:skill | owner/repo | folder> [--only a,b] [--force]
 *       Copy skills into .claude/skills/ for workflows to use: an installed pack such as
 *       gstack or pstack, one skill of it, a GitHub repo, or a folder. Instruction files only.
 *   shipwise skills              The repo's skills, and the packs installed on this machine.
 *   shipwise list                The repo's workflows.
 *   shipwise check [name]        Check the workflows (or one); exits 1 on errors.
 *
 *   Used by the /shipwise command in Claude Code, which conducts a run node by node:
 *   shipwise start <workflow> [--arg key=value ...]   (the task on stdin, or --task <text>)
 *   shipwise next <run> --node <id> [--agent-id <id>] [--exit-code <n>]
 *                 [--outcome approved|changes] [--feedback <text>]   (the reply on stdin)
 *   shipwise status [run]        A run's current action, or the recent runs.
 *   shipwise goto <run> <node>   Send a stuck run to a node.
 *   shipwise stop <run>          End a run.
 *
 *   shipwise version
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import {
  currentAction, gotoNode, listFlows, listShipwiseRuns, readFlow, record, startRun, stopRun,
} from '../lib/engine.js';
import { errorMessage } from '../lib/errors.js';
import { CLI_FILE, FLOWS_DIR, NPX, RUNS_DIR, checkFlow } from '../lib/flow.js';
import { claudeConfigDir, projectSlug } from '../lib/runs.js';
import { SKILLS_DIR, importSkills, installedSkills, repoSkills } from '../lib/skills.js';
import { DEFAULT_PORT, startUi } from '../lib/ui.js';
import { WORKFLOWS_DIR, listWorkflows, readWorkflow } from '../lib/workflows.js';

const PKG = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const VERSION = JSON.parse(fs.readFileSync(path.join(PKG, 'package.json'), 'utf8')).version;
const TEMPLATES = path.join(PKG, 'templates');

/** shipwise's own commands: template file → where it goes in the repo. Init keeps them current. */
const COMMAND_FILES = {
  'SKILL.md': `${SKILLS_DIR}/shipwise/SKILL.md`,
  'commands/shipwise/skill-writing.md': `${SKILLS_DIR}/shipwise/skill-writing.md`,
  'commands/shipwise-setup/SKILL.md': `${SKILLS_DIR}/shipwise-setup/SKILL.md`,
};

/** What init adds to .gitignore: run records are local. */
const IGNORED = [`/${RUNS_DIR}/`];

/** Whether this runs in the shipwise image, whose Dockerfile sets it. */
const IN_DOCKER = process.env.SHIPWISE_IN_DOCKER === '1';

/** The image this one was published as, for the CLI line init writes from inside it. */
const IMAGE = process.env.SHIPWISE_IMAGE || 'ghcr.io/bantonlab/shipwise:latest';

/**
 * The CLI line init writes to CLI_FILE from inside the image. The repo is mounted at its own
 * path, so run records and paths match the host's.
 */
const DOCKER_CLI = 'docker run --rm -i --user "$(id -u):$(id -g)" -e CLAUDE_CODE_SESSION_ID '
  + '-v "$(git rev-parse --show-toplevel):$(git rev-parse --show-toplevel)" -w "$PWD" ';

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
 * SHIPWISE_ROOT names it instead. Without git (the Docker image has none), it's the nearest
 * folder up from here that has a .git.
 *
 * @returns {string} The repo root.
 */
function findRepoRoot() {
  return repoRoot() ?? die(IN_DOCKER
    ? 'no git repository here: mount your repo at its own path, with -v "$PWD:$PWD" -w "$PWD"'
    : 'not inside a git repository');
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
 * `shipwise init`: adds shipwise's commands, the starter skills and the default workflows,
 * and gitignores run records. Updates shipwise's own commands; keeps everything else the repo
 * already has.
 *
 * @param {boolean} [next] - Print what to do next.
 */
function cmdInit(next = true) {
  const root = findRepoRoot();

  for (const [from, to] of Object.entries(COMMAND_FILES)) {
    const dest = path.join(root, to);
    const text = fs.readFileSync(path.join(TEMPLATES, from), 'utf8');
    const old = fs.existsSync(dest) ? fs.readFileSync(dest, 'utf8') : null;
    if (old === text) continue;
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    fs.writeFileSync(dest, text);
    console.log(`${old === null ? '+' : '~'} ${to}`);
  }

  const skills = path.join(TEMPLATES, 'skills');
  for (const name of fs.readdirSync(skills).sort()) {
    const dest = path.join(root, SKILLS_DIR, name);
    if (fs.existsSync(dest)) continue;
    fs.cpSync(path.join(skills, name), dest, { recursive: true });
    console.log(`+ ${SKILLS_DIR}/${name}/`);
  }

  const flows = path.join(TEMPLATES, 'flows');
  for (const file of fs.readdirSync(flows).filter((each) => each.endsWith('.json')).sort()) {
    const dest = path.join(root, FLOWS_DIR, file);
    if (fs.existsSync(dest)) continue;
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    fs.copyFileSync(path.join(flows, file), dest);
    console.log(`+ ${FLOWS_DIR}/${file}`);
  }

  const cliFile = path.join(root, CLI_FILE);
  if (IN_DOCKER && !fs.existsSync(cliFile)) {
    fs.mkdirSync(path.dirname(cliFile), { recursive: true });
    fs.writeFileSync(cliFile, `${DOCKER_CLI}${IMAGE}\n`);
    console.log(`+ ${CLI_FILE}`);
  }

  const gitignore = path.join(root, '.gitignore');
  const ignored = fs.existsSync(gitignore) ? fs.readFileSync(gitignore, 'utf8') : '';
  const missing = IGNORED.filter((line) => !ignored.split('\n').includes(line));
  if (missing.length) {
    const lead = ignored && !ignored.endsWith('\n') ? '\n' : '';
    fs.appendFileSync(gitignore, `${lead}# shipwise run records\n${missing.join('\n')}\n`);
    console.log('~ .gitignore');
  }

  if (!next) return;
  const ui = IN_DOCKER
    ? `docker run --rm -it -p 127.0.0.1:${DEFAULT_PORT}:${DEFAULT_PORT} -v "$PWD:$PWD" -w "$PWD" ${IMAGE}`
    : NPX.replace(' -y', '');
  console.log(`
Next:
${NEXT_STEPS}
  3. Draw your own: ${ui}
  4. Commit .claude/ (runs stay out of git).`);
}

/** The first steps after setting a repo up. */
const NEXT_STEPS = `  1. In Claude Code, run /shipwise-setup to fill in the starter skills for this repo.
  2. Run a workflow on a task: /shipwise build <task>. /shipwise alone lists them.`;

/**
 * `shipwise` alone: sets the repo up the first time, keeps shipwise's own commands current,
 * and opens the page.
 */
async function cmdDefault() {
  const root = findRepoRoot();
  const first = !fs.existsSync(path.join(root, COMMAND_FILES['SKILL.md']));
  if (first) console.log(`Setting up ${path.basename(root)} for shipwise:`);
  cmdInit(false);
  if (first) console.log(`\nNext:\n${NEXT_STEPS}\n  3. Commit .claude/ (runs stay out of git).\n`);

  await cmdUi({ port: values.port, host: values.host, open: !values['no-open'], docker: values.docker });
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

  /** @type {Record<string, string>} */
  const args = {};
  for (const pair of opts.arg ?? []) {
    const at = pair.indexOf('=');
    if (at < 1) die(`--arg takes key=value, not "${pair}"`);
    args[pair.slice(0, at)] = pair.slice(at + 1);
  }

  printAction(attempt(() => startRun(root, name, {
    task,
    args,
    session: process.env.CLAUDE_CODE_SESSION_ID ?? '',
  })));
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
 * @param {string} [opts.host] - The address to listen on (set inside the Docker image).
 * @param {boolean} opts.open - Open the page in a browser.
 * @param {boolean} [opts.docker] - Run it in a container.
 */
async function cmdUi(opts) {
  const root = findRepoRoot();
  const port = opts.port ? Number(opts.port) : DEFAULT_PORT;
  if (!Number.isInteger(port) || port < 0 || port > 65535) die('--port takes a port number (0 for any free one)');

  if (opts.docker && !IN_DOCKER) {
    if (!dockerRunning()) die('--docker needs Docker running; without it, the page runs on Node');
    if (port === 0) die('--docker needs a fixed --port');
    await uiInDocker(root, port, opts.open);
    return;
  }

  const projectDir = process.env.SHIPWISE_PROJECT_DIR
    ?? path.join(claudeConfigDir(), 'projects', projectSlug(root));
  const ui = await startUi({
    root,
    projectDir,
    port,
    // in the image, the port is published by Docker (on 127.0.0.1, as the docs show)
    host: opts.host ?? (IN_DOCKER ? '0.0.0.0' : undefined),
    token: process.env.SHIPWISE_UI_TOKEN,
    version: VERSION,
  }).catch((err) => die(`couldn't start on port ${port}: ${errorMessage(err)} (try --port)`));

  console.log(`shipwise ui: ${ui.url}\nCtrl+C stops it.`);
  if (IN_DOCKER && !fs.existsSync(projectDir)) {
    console.log(`Sessions and Claude Code's runs aren't visible: mount your Claude folder's projects/ at ${path.dirname(projectDir)}.`);
  }
  if (opts.open && !IN_DOCKER) openInBrowser(ui.url);
  for (const signal of ['SIGINT', 'SIGTERM']) {
    process.on(signal, () => ui.close().then(() => process.exit(0)));
  }
}

/**
 * Whether Docker is installed and its daemon answers.
 *
 * @returns {boolean} True when `docker version` works.
 */
function dockerRunning() {
  return spawnSync('docker', ['version'], { stdio: 'ignore' }).status === 0;
}

/**
 * The Docker options that let the container list the skills installed on this machine: your
 * personal skills folder and installed plugins, read only, and nothing else of Claude Code's
 * folder (not its login, settings or history). They're mounted at the paths they have here, so
 * links between them (gstack links its skills into the skills folder) still resolve; so does a
 * skill linked in from elsewhere, whose folder is mounted too. Windows paths can't be used in
 * the container, so there they go under /claude-config, and only links inside it work.
 *
 * @param {string} config - Claude Code's folder on this machine.
 * @returns {string[]} The `-v` and `-e` options.
 */
function skillMounts(config) {
  const inContainer = process.platform === 'win32' ? '/claude-config' : config;
  /** @type {string[]} */
  const options = ['-e', `CLAUDE_CONFIG_DIR=${inContainer}`];

  const personal = path.join(config, 'skills');
  for (const [from, to] of [
    [personal, path.posix.join(inContainer, 'skills')],
    [path.join(config, 'plugins', 'cache'), path.posix.join(inContainer, 'plugins', 'cache')],
  ]) {
    if (fs.existsSync(from)) options.push('-v', `${from}:${to}:ro`);
  }

  if (process.platform !== 'win32') {
    const outside = new Set();
    for (const name of safeReaddir(personal)) {
      let real;
      try {
        real = fs.realpathSync(path.join(personal, name));
      } catch {
        continue;
      }
      if (!real.startsWith(`${personal}${path.sep}`) && fs.statSync(real).isDirectory()) outside.add(real);
    }
    for (const dir of outside) options.push('-v', `${dir}:${dir}:ro`);
  }

  return options;
}

/**
 * A folder's entries, or none when it can't be read.
 *
 * @param {string} dir - The folder.
 * @returns {string[]} The entry names.
 */
function safeReaddir(dir) {
  try {
    return fs.readdirSync(dir);
  } catch {
    return [];
  }
}

/**
 * Runs the page in a container built from this package. The repo is mounted read only except
 * the two workflow folders (.claude/shipwise/workflows/ and .claude/workflows/), and the repo's Claude Code project folder (where its runs are) and the
 * installed skills (see skillMounts) read only. The port is published on 127.0.0.1 only, and
 * the container runs as you, with no capabilities
 * and a read-only file system.
 *
 * @param {string} root - The repo root.
 * @param {number} port - The port to publish.
 * @param {boolean} open - Open the page once it's up.
 */
async function uiInDocker(root, port, open) {
  // a local checkout is rebuilt every time (Docker's cache makes that quick); a release once
  const image = `shipwise-ui:${VERSION}`;
  const missing = spawnSync('docker', ['image', 'inspect', image], { stdio: 'ignore' }).status !== 0;
  if (missing || fs.existsSync(path.join(PKG, '.git'))) {
    console.log(`Building the ${image} image…`);
    const built = spawnSync('docker', ['build', '-q', '-t', image, PKG], { stdio: ['ignore', 'ignore', 'inherit'] });
    if (built.status !== 0) die('the image didn\'t build');
  }

  const scripts = path.join(root, WORKFLOWS_DIR);
  const flows = path.join(root, FLOWS_DIR);
  fs.mkdirSync(scripts, { recursive: true });
  fs.mkdirSync(flows, { recursive: true });
  const projectDir = path.join(claudeConfigDir(), 'projects', projectSlug(root));
  const runs = fs.existsSync(projectDir)
    ? ['-v', `${projectDir}:/claude-project:ro`, '-e', 'SHIPWISE_PROJECT_DIR=/claude-project']
    : [];
  const skills = skillMounts(claudeConfigDir());

  // as you, so the workflow files it saves are yours; Windows has no uid, and Docker Desktop
  // maps file ownership itself
  const user = process.getuid && process.getgid
    ? ['--user', `${process.getuid()}:${process.getgid()}`]
    : [];
  const token = crypto.randomBytes(24).toString('base64url');
  const args = [
    'run', '--rm', '--init',
    '-p', `127.0.0.1:${port}:${port}`,
    ...user,
    '--read-only', '--tmpfs', '/tmp', '--cap-drop', 'ALL',
    '--security-opt', 'no-new-privileges',
    // at their own paths, so paths and resume commands match this machine's
    '-v', `${root}:${root}:ro`,
    '-v', `${scripts}:${scripts}`,
    '-v', `${flows}:${flows}`,
    '-w', root,
    ...runs,
    ...skills,
    '-e', `SHIPWISE_ROOT=${root}`,
    '-e', `SHIPWISE_UI_TOKEN=${token}`,
    image,
    'ui', '--port', String(port),
  ];

  const container = spawn('docker', args, { stdio: ['ignore', 'inherit', 'inherit'] });
  container.on('exit', (code) => process.exit(code ?? 0));
  // Ctrl+C reaches docker as well, which stops the container and so this process
  process.on('SIGINT', () => {});

  // the container prints the link; this only opens it
  if (!(await waitForPort(port))) die(`the container didn't answer on port ${port}`);
  if (open) openInBrowser(`http://127.0.0.1:${port}/?token=${token}`);
}

/**
 * Waits for something to answer HTTP on a local port.
 *
 * @param {number} port - The port.
 * @returns {Promise<boolean>} True once it answers; false after about 20 seconds.
 */
async function waitForPort(port) {
  for (let tries = 0; tries < 80; tries += 1) {
    try {
      await fetch(`http://127.0.0.1:${port}/`);
      return true;
    } catch {
      await new Promise((resolve) => setTimeout(resolve, 250));
    }
  }

  return false;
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

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    help: { type: 'boolean', short: 'h' },
    'no-open': { type: 'boolean' },
    port: { type: 'string' },
    host: { type: 'string' },
    docker: { type: 'boolean' },
    only: { type: 'string' },
    force: { type: 'boolean' },
    task: { type: 'string' },
    'task-file': { type: 'string' },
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
  init: () => cmdInit(),
  list: () => cmdList(),
  check: () => cmdCheck(positionals[1]),
  import: () => cmdImport(positionals[1], { only: values.only, force: values.force }),
  skills: () => cmdSkills(),
  start: () => cmdStart(positionals[1], values),
  next: () => cmdNext(positionals[1], values),
  status: () => cmdStatus(positionals[1]),
  goto: () => printAction(attempt(() => gotoNode(findRepoRoot(), positionals[1] ?? '', positionals[2] ?? ''))),
  stop: () => {
    const run = attempt(() => stopRun(findRepoRoot(), positionals[1] ?? ''));
    console.log(`${run.id} stopped.`);
  },
  ui: () => {
    cmdUi({ port: values.port, host: values.host, open: !values['no-open'], docker: values.docker });
  },
  version: () => console.log(VERSION),
};

const command = positionals[0];
if (command && Object.hasOwn(COMMANDS, command)) {
  COMMANDS[command]();
} else if (!command && !values.help && inRepo()) {
  cmdDefault();
} else {
  printUsage();
  process.exit(command && !values.help ? 1 : 0);
}
