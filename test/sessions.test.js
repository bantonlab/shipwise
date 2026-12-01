import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { listSessions } from '../lib/sessions.js';
import { tempDir } from './helpers.js';

/**
 * Writes a transcript.
 *
 * @param {string} dir - The project folder.
 * @param {string} id - The session id.
 * @param {object[]} entries - Its lines.
 * @param {Date} mtime - When it last changed.
 */
function transcript(dir, id, entries, mtime) {
  const file = path.join(dir, `${id}.jsonl`);
  fs.writeFileSync(file, entries.map((entry) => JSON.stringify(entry)).join('\n'));
  fs.utimesSync(file, mtime, mtime);
}

test('sessions show their first typed prompt, branch and whether they are active', () => {
  const dir = tempDir();
  const now = new Date('2026-11-23T12:00:00Z');
  const old = '11111111-1111-4111-8111-111111111111';
  const live = '22222222-2222-4222-8222-222222222222';
  transcript(dir, old, [
    { type: 'user', message: { content: '<command-name>/clear</command-name>' }, timestamp: '2026-11-22T09:00:00Z' },
    { type: 'user', message: { content: 'Fix the   login bug' }, gitBranch: 'fix-login', timestamp: '2026-11-22T09:00:01Z' },
    { type: 'user', isSidechain: true, message: { content: 'subagent prompt' } },
    { type: 'user', message: { content: [{ type: 'text', text: 'And add a test' }] } },
  ], new Date('2026-11-22T10:00:00Z'));
  transcript(dir, live, [
    { type: 'user', message: { content: 'Start' }, gitBranch: 'main' },
    { type: 'custom-title', customTitle: 'Dark mode' },
  ], new Date(now.getTime() - 30_000));
  fs.writeFileSync(path.join(dir, 'notes.txt'), 'not a session');

  const sessions = listSessions(dir, now);
  assert.deepEqual(sessions.map((s) => [s.id, s.title, s.branch, s.active, s.prompts]), [
    [live, 'Dark mode', 'main', true, 1],
    [old, 'Fix the login bug', 'fix-login', false, 2],
  ]);
  assert.deepEqual(listSessions(path.join(dir, 'missing')), []);
});
