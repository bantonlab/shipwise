/**
 * Claude Code workflow runs for one repo, read from where Claude Code keeps them. Read only.
 *
 * Claude Code keeps each project's sessions in <config>/projects/<slug>/, where <config> is
 * CLAUDE_CONFIG_DIR or ~/.claude and <slug> is the repo path with every character outside
 * a-z, A-Z and 0-9 turned into "-". Per session, a workflow run leaves:
 *
 *   <session>/workflows/<runId>.json                      the run: status, phases, each agent's
 *                                                         state and tokens, logs and result
 *   <session>/workflows/scripts/<name>-<runId>.js         the script it ran
 *   <session>/subagents/workflows/<runId>/journal.jsonl   one line as each agent starts and
 *                                                         finishes, written as the run goes
 *
 * A run with a journal but no <runId>.json yet is still going, so it's shown from its journal.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

/** At most this many runs are listed, newest first. */
const MAX_RUNS = 40;

/** Results and previews are cut to this many characters. */
const MAX_TEXT = 4000;

/**
 * One agent in a run.
 *
 * @typedef {object} RunAgent
 * @property {string} label - Its label.
 * @property {string} phase - The phase it ran in, or ''.
 * @property {string} state - queued, running, done, error or skipped.
 * @property {string} [model] - The model it ran on.
 * @property {number} [tokens] - Tokens it used.
 * @property {number} [durationMs] - How long it took.
 * @property {string} [prompt] - The start of its prompt.
 * @property {string} [result] - The start of what it returned.
 */

/**
 * One run, as the page shows it.
 *
 * @typedef {object} Run
 * @property {string} runId - The run's id.
 * @property {string} session - The Claude Code session it ran in.
 * @property {string} name - The workflow's meta.name.
 * @property {string} status - running, completed, failed, killed or whatever Claude Code says.
 * @property {string} started - When it started, as an ISO date, or ''.
 * @property {number} [durationMs] - How long it took.
 * @property {number} [tokens] - Tokens used by all its agents.
 * @property {{ title: string, detail?: string }[]} phases - Its phases from meta.
 * @property {RunAgent[]} agents - Its agents, in the order they started.
 * @property {string[]} logs - Its log() lines.
 * @property {string} result - The start of its result, as JSON, or ''.
 * @property {string} scriptPath - The script it ran.
 */

/**
 * Claude Code's config folder.
 *
 * @returns {string} CLAUDE_CONFIG_DIR, or ~/.claude.
 */
export function claudeConfigDir() {
  return process.env.CLAUDE_CONFIG_DIR || path.join(os.homedir(), '.claude');
}

/**
 * The name of a repo's folder in Claude Code's projects folder.
 *
 * @param {string} root - The repo root, as Claude Code saw it.
 * @returns {string} The slug.
 */
export function projectSlug(root) {
  return root.replace(/[^a-zA-Z0-9]/g, '-');
}

/**
 * The repo's workflow runs, newest first.
 *
 * @param {string} projectDir - The repo's folder in Claude Code's projects folder.
 * @returns {Run[]} Up to MAX_RUNS runs.
 */
export function listRuns(projectDir) {
  /** @type {Run[]} */
  const runs = [];

  for (const session of entries(projectDir)) {
    const sessionDir = path.join(projectDir, session);
    const summaries = path.join(sessionDir, 'workflows');
    const journals = path.join(sessionDir, 'subagents', 'workflows');

    /** @type {Set<string>} */
    const seen = new Set();
    for (const file of entries(summaries).filter((name) => name.endsWith('.json'))) {
      const run = fromSummary(readJson(path.join(summaries, file)), session);
      if (run) {
        runs.push(run);
        seen.add(run.runId);
      }
    }
    for (const runId of entries(journals)) {
      if (!seen.has(runId)) runs.push(fromJournal(sessionDir, session, runId));
    }
  }

  return runs.sort((a, b) => b.started.localeCompare(a.started)).slice(0, MAX_RUNS);
}

/**
 * A run from its <runId>.json.
 *
 * @param {any} data - The parsed file.
 * @param {string} session - The session it's in.
 * @returns {Run | null} The run, or null when the file isn't one.
 */
function fromSummary(data, session) {
  if (!data || typeof data.runId !== 'string') return null;

  const progress = Array.isArray(data.workflowProgress) ? data.workflowProgress : [];
  const agents = progress
    .filter((/** @type {any} */ entry) => entry?.type === 'workflow_agent')
    .map((/** @type {any} */ entry) => ({
      label: String(entry.label ?? ''),
      phase: String(entry.phaseTitle ?? ''),
      state: String(entry.state ?? ''),
      model: entry.model,
      tokens: entry.tokens,
      durationMs: entry.durationMs,
      prompt: cut(entry.promptPreview),
      result: cut(entry.resultPreview),
    }));

  return {
    runId: data.runId,
    session,
    name: String(data.workflowName ?? ''),
    status: String(data.status ?? 'unknown'),
    started: isoDate(data.startTime) || String(data.timestamp ?? ''),
    durationMs: data.durationMs,
    tokens: data.totalTokens,
    phases: Array.isArray(data.phases) ? data.phases : [],
    agents,
    logs: Array.isArray(data.logs) ? data.logs.map(String) : [],
    result: data.result === undefined ? '' : cut(JSON.stringify(data.result, null, 2)),
    scriptPath: String(data.scriptPath ?? ''),
  };
}

/**
 * A run still going, from its journal and its script.
 *
 * @param {string} sessionDir - The session's folder.
 * @param {string} session - The session id.
 * @param {string} runId - The run id.
 * @returns {Run} The run, as far as the journal shows it.
 */
function fromJournal(sessionDir, session, runId) {
  const journal = path.join(sessionDir, 'subagents', 'workflows', runId, 'journal.jsonl');
  /** @type {Map<string, RunAgent>} */
  const agents = new Map();

  for (const line of readText(journal).split('\n')) {
    /** @type {any} */
    let entry = null;
    try {
      entry = JSON.parse(line);
    } catch {
      continue;
    }
    const key = String(entry?.agentId ?? entry?.key ?? '');
    if (entry?.type === 'started') {
      agents.set(key, {
        label: String(entry.label ?? ''),
        phase: String(entry.phase ?? ''),
        state: 'running',
      });
    } else if (entry?.type === 'result') {
      const agent = agents.get(key) ?? { label: '', phase: '', state: 'done' };
      agents.set(key, { ...agent, state: 'done', result: cut(JSON.stringify(entry.result)) });
    }
  }

  const scripts = path.join(sessionDir, 'workflows', 'scripts');
  const script = entries(scripts).find((file) => file.endsWith(`-${runId}.js`));
  const name = script ? script.slice(0, -`-${runId}.js`.length) : '';
  let started = '';
  try {
    started = fs.statSync(journal).birthtime.toISOString();
  } catch {
    // no journal yet
  }

  return {
    runId,
    session,
    name,
    status: 'running',
    started,
    phases: [],
    agents: [...agents.values()],
    logs: [],
    result: '',
    scriptPath: script ? path.join(scripts, script) : '',
  };
}

// ---------------------------------------------------------------------------------------------
// Helpers

/**
 * A folder's entries.
 *
 * @param {string} dir - The folder.
 * @returns {string[]} Its entry names, or none when it can't be read.
 */
function entries(dir) {
  try {
    return fs.readdirSync(dir);
  } catch {
    return [];
  }
}

/**
 * A file's text.
 *
 * @param {string} file - The file.
 * @returns {string} Its text, or '' when it can't be read.
 */
function readText(file) {
  try {
    return fs.readFileSync(file, 'utf8');
  } catch {
    return '';
  }
}

/**
 * A JSON file's contents.
 *
 * @param {string} file - The file.
 * @returns {unknown} The parsed value, or null.
 */
function readJson(file) {
  try {
    return JSON.parse(readText(file));
  } catch {
    return null;
  }
}

/**
 * A time in milliseconds as an ISO date.
 *
 * @param {unknown} ms - Milliseconds since 1970.
 * @returns {string} The date, or '' when it isn't a number.
 */
function isoDate(ms) {
  return typeof ms === 'number' && Number.isFinite(ms) ? new Date(ms).toISOString() : '';
}

/**
 * Text cut to MAX_TEXT characters.
 *
 * @param {unknown} text - The text.
 * @returns {string} The text, or '' when there's none.
 */
function cut(text) {
  if (typeof text !== 'string') return '';
  return text.length > MAX_TEXT ? `${text.slice(0, MAX_TEXT)}…` : text;
}
