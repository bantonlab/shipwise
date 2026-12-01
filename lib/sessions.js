/**
 * Claude Code sessions for the repo, read from their transcripts in Claude Code's projects
 * folder (<config>/projects/<slug>/<session id>.jsonl), for the Sessions tab.
 *
 * Only the start of each transcript is read, for its first prompt and branch; when it last
 * changed comes from the file, so listing stays cheap however long the sessions get.
 */
import fs from 'node:fs';
import path from 'node:path';

const HEAD_BYTES = 128 * 1024;
const ACTIVE_MS = 2 * 60 * 1000;
const MAX_SESSIONS = 30;
const SESSION_FILE = /^[0-9a-f-]{36}\.jsonl$/;

/**
 * A Claude Code session.
 *
 * @typedef {object} Session
 * @property {string} id - Its id, as `claude --resume` takes it.
 * @property {string} title - Its first prompt, cut short.
 * @property {string} branch - The git branch it started on.
 * @property {string} started - When it started, as an ISO date.
 * @property {string} updated - When it last wrote to its transcript.
 * @property {boolean} active - Whether it wrote in the last two minutes.
 * @property {number} prompts - How many prompts the person typed, in the part read.
 */

/**
 * The repo's Claude Code sessions, most recently active first.
 *
 * @param {string} projectDir - The repo's folder in Claude Code's projects folder.
 * @param {Date} [now] - The time, for tests.
 * @returns {Session[]} Up to MAX_SESSIONS sessions.
 */
export function listSessions(projectDir, now = new Date()) {
  /** @type {Session[]} */
  const sessions = [];
  let files = [];
  try {
    files = fs.readdirSync(projectDir).filter((file) => SESSION_FILE.test(file));
  } catch {
    return [];
  }

  for (const file of files) {
    const full = path.join(projectDir, file);
    let stat;
    try {
      stat = fs.statSync(full);
    } catch {
      continue;
    }
    const head = readHead(full);
    const facts = headFacts(head);
    sessions.push({
      id: file.slice(0, -'.jsonl'.length),
      title: facts.title || '(no prompt yet)',
      branch: facts.branch,
      started: facts.started || stat.birthtime.toISOString(),
      updated: stat.mtime.toISOString(),
      active: now.getTime() - stat.mtime.getTime() < ACTIVE_MS,
      prompts: facts.prompts,
    });
  }

  return sessions.sort((a, b) => b.updated.localeCompare(a.updated)).slice(0, MAX_SESSIONS);
}

/**
 * What the start of a transcript says: the first prompt, the branch, when it started.
 *
 * @param {string} head - The transcript's first lines.
 * @returns {{ title: string, branch: string, started: string, prompts: number }} The facts.
 */
function headFacts(head) {
  let title = '';
  let branch = '';
  let started = '';
  let prompts = 0;

  for (const line of head.split('\n')) {
    /** @type {any} */
    let entry;
    try {
      entry = JSON.parse(line);
    } catch {
      continue;
    }
    if (entry?.type === 'custom-title' && typeof entry.customTitle === 'string') title = entry.customTitle;
    if (entry?.type !== 'user' || entry.isSidechain) continue;
    const text = promptText(entry.message?.content);
    if (!text) continue;

    prompts += 1;
    if (!started && typeof entry.timestamp === 'string') started = entry.timestamp;
    if (!branch && typeof entry.gitBranch === 'string') branch = entry.gitBranch;
    if (!title) title = text.replace(/\s+/g, ' ').trim().slice(0, 140);
  }

  return { title, branch, started, prompts };
}

/**
 * The text a person typed, from a user message's content; not tool results or system notes.
 *
 * @param {unknown} content - The message content: a string, or a list of parts.
 * @returns {string} The text, or '' when it isn't a typed prompt.
 */
function promptText(content) {
  let text = '';
  if (typeof content === 'string') text = content;
  else if (Array.isArray(content)) {
    text = content
      .filter((part) => part?.type === 'text' && typeof part.text === 'string')
      .map((part) => part.text)
      .join(' ');
  }
  text = text.trim();
  // commands, hook output and reminders arrive as user messages wrapped in tags
  if (!text || text.startsWith('<') || text.startsWith('[Request interrupted')) return '';

  return text;
}

/**
 * The first part of a file.
 *
 * @param {string} file - The file.
 * @returns {string} Up to HEAD_BYTES of it, as text.
 */
function readHead(file) {
  let fd;
  try {
    fd = fs.openSync(file, 'r');
    const buffer = Buffer.alloc(HEAD_BYTES);
    const read = fs.readSync(fd, buffer, 0, HEAD_BYTES, 0);
    return buffer.subarray(0, read).toString('utf8');
  } catch {
    return '';
  } finally {
    if (fd !== undefined) fs.closeSync(fd);
  }
}
