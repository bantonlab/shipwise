/**
 * Test helpers: temporary repos, and running a workflow script with stand-in hooks.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import vm from 'node:vm';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

export const PKG = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const CLI = path.join(PKG, 'bin', 'shipwise.js');

/**
 * A new temporary folder, removed when the process exits.
 *
 * @param {string} [prefix] - The folder name's start.
 * @returns {string} Its path.
 */
export function tempDir(prefix = 'shipwise-test-') {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), prefix)));
  process.on('exit', () => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

/**
 * A new temporary git repo.
 *
 * @returns {string} Its root.
 */
export function tempRepo() {
  const root = tempDir('shipwise-repo-');
  spawnSync('git', ['init', '--quiet'], { cwd: root });
  return root;
}

/**
 * Runs the CLI in a folder.
 *
 * @param {string} cwd - Where to run it.
 * @param {string[]} args - Its arguments.
 * @param {Record<string, string>} [env] - Extra environment.
 * @param {string} [input] - What to send on standard input.
 * @returns {{ status: number | null, out: string }} Its exit status, and stdout and stderr together.
 */
export function cli(cwd, args, env = {}, input = '') {
  const result = spawnSync(process.execPath, [CLI, ...args], {
    cwd,
    input,
    encoding: 'utf8',
    env: { ...process.env, SHIPWISE_ROOT: '', ...env },
  });
  return { status: result.status, out: `${result.stdout}${result.stderr}` };
}

/**
 * An agent call a script made.
 *
 * @typedef {object} AgentCall
 * @property {string} prompt - Its prompt.
 * @property {any} opts - Its options.
 */

/**
 * Runs a workflow script the way the Workflow tool does, with stand-in hooks.
 *
 * @param {string} code - The script.
 * @param {unknown} args - Its args.
 * @param {(prompt: string, opts: any) => unknown} answer - What each agent returns.
 * @returns {Promise<{ result: any, calls: AgentCall[], phases: string[], logs: string[] }>}
 *   What it returned (as plain JSON), and the calls it made.
 */
export async function runScript(code, args, answer) {
  /** @type {AgentCall[]} */
  const calls = [];
  /** @type {string[]} */
  const phases = [];
  /** @type {string[]} */
  const logs = [];
  const body = code.replace('export const meta =', 'const meta =');
  const source = '(async function (agent, parallel, pipeline, phase, log, workflow, args, budget) {\n'
    + `${body}\n})`;
  const fn = new vm.Script(source).runInNewContext({});

  /**
   * The agent hook.
   *
   * @param {string} prompt - The prompt.
   * @param {any} opts - The options.
   * @returns {Promise<unknown>} The answer.
   */
  const agent = async (prompt, opts) => {
    calls.push({ prompt, opts: JSON.parse(JSON.stringify(opts ?? {})) });
    return answer(prompt, opts);
  };

  /**
   * The parallel hook: failures become null.
   *
   * @param {(() => Promise<unknown>)[]} thunks - The tasks.
   * @returns {Promise<unknown[]>} Their results.
   */
  const parallel = (thunks) => Promise.all(thunks.map((thunk) => thunk().catch(() => null)));

  /**
   * The pipeline hook: each item through every stage.
   *
   * @param {unknown[]} items - The items.
   * @param {...((prev: unknown, item: unknown, index: number) => Promise<unknown>)} stages - The
   *   stages.
   * @returns {Promise<unknown[]>} Each item's last result.
   */
  const pipeline = (items, ...stages) => Promise.all(items.map(async (item, index) => {
    let prev = item;
    for (const stage of stages) prev = await stage(prev, item, index);
    return prev;
  }));

  const result = await fn(agent, parallel, pipeline, (/** @type {string} */ title) => phases.push(title),
    (/** @type {string} */ message) => logs.push(message), null, args, null);

  return { result: JSON.parse(JSON.stringify(result ?? null)), calls, phases, logs };
}
