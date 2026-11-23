import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { listRuns, projectSlug } from '../lib/runs.js';
import { tempDir } from './helpers.js';

test('runs are read from Claude Code\'s run summaries and, while running, its journals', () => {
  const project = tempDir();
  const session = path.join(project, 'sess-1');
  fs.mkdirSync(path.join(session, 'workflows', 'scripts'), { recursive: true });
  fs.writeFileSync(path.join(session, 'workflows', 'wf_done.json'), JSON.stringify({
    runId: 'wf_done',
    workflowName: 'build',
    status: 'completed',
    startTime: Date.parse('2026-11-01T10:00:00Z'),
    durationMs: 61000,
    totalTokens: 1200,
    phases: [{ title: 'Implement' }],
    logs: ['hello'],
    result: { ok: true },
    workflowProgress: [
      { type: 'workflow_phase', title: 'Implement' },
      { type: 'workflow_agent', label: 'implement', phaseTitle: 'Implement', state: 'done', promptPreview: 'Do it', resultPreview: 'Did it' },
    ],
  }));

  const running = path.join(session, 'subagents', 'workflows', 'wf_live');
  fs.mkdirSync(running, { recursive: true });
  fs.writeFileSync(path.join(session, 'workflows', 'scripts', 'review-wf_live.js'), '');
  fs.writeFileSync(path.join(running, 'journal.jsonl'), [
    { type: 'launched' },
    { type: 'started', key: 'k1', agentId: 'a1', label: 'review-core', phase: 'Review' },
    { type: 'started', key: 'k2', agentId: 'a2', label: 'review-data', phase: 'Review' },
    { type: 'result', key: 'k1', agentId: 'a1', result: { findings: [] } },
  ].map((line) => JSON.stringify(line)).join('\n'));

  const runs = listRuns(project);
  assert.equal(runs.length, 2);
  const done = runs.find((run) => run.runId === 'wf_done');
  assert.equal(done?.name, 'build');
  assert.equal(done?.session, 'sess-1');
  assert.deepEqual(done?.agents.map((agent) => [agent.label, agent.phase, agent.state, agent.result]),
    [['implement', 'Implement', 'done', 'Did it']]);

  const live = runs.find((run) => run.runId === 'wf_live');
  assert.equal(live?.name, 'review');
  assert.equal(live?.status, 'running');
  assert.deepEqual(live?.agents.map((agent) => [agent.label, agent.state]), [['review-core', 'done'], ['review-data', 'running']]);
});

test('a missing project folder means no runs, and the slug matches Claude Code\'s', () => {
  assert.deepEqual(listRuns('/nonexistent/project'), []);
  assert.equal(projectSlug('/home/me/code/my.repo'), '-home-me-code-my-repo');
});
