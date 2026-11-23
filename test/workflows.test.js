import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  checkScript, isWorkflowFile, listWorkflows, outline, readWorkflow, saveWorkflow,
} from '../lib/workflows.js';
import { tempRepo } from './helpers.js';

const HAND_WRITTEN = `export const meta = {
  name: 'sweep',
  description: 'Sweep { braces } in strings',
  phases: [{ title: 'Find' }],
}
phase('Find')
const found = await agent(\`Find \${args}\`, { label: 'finder' })
return found
`;

test('a hand-written script is checked and outlined, and opens as code', () => {
  assert.deepEqual(checkScript(HAND_WRITTEN), { errors: [], warnings: [] });
  assert.deepEqual(outline(HAND_WRITTEN).map((item) => [item.kind, item.text]), [
    ['phase', 'Find'],
    ['agent', 'finder'],
  ]);

  const root = tempRepo();
  saveWorkflow(root, 'sweep.js', HAND_WRITTEN);
  const workflow = readWorkflow(root, 'sweep.js');
  assert.equal(workflow.code, HAND_WRITTEN);
  assert.equal(workflow.meta?.name, 'sweep');
});

test('the checks catch what the Workflow tool rejects', () => {
  /**
   * The errors a script gets, as one string.
   *
   * @param {string} code - The script.
   * @returns {string} Its errors.
   */
  const errors = (code) => checkScript(code).errors.join('\n');
  assert.match(errors('const x = 1'), /export const meta/);
  assert.match(errors("export const meta = { name: 'x', description: String(1) }\n"), /literal/);
  assert.match(errors("export const meta = { name: 'x', description: 'y' }\nconst t = Date.now()"), /Date\.now/);
  assert.match(errors("export const meta = { name: 'x', description: 'y' }\nconst = 1"), /./);
  assert.match(checkScript("export const meta = { name: 'x', description: 'y' }\nphase('Q')\nawait agent('a')")
    .warnings.join(), /Q/);
});

test('workflows are numbered by file name, and file names are restricted', () => {
  const root = tempRepo();
  saveWorkflow(root, 'b.js', HAND_WRITTEN.replace("'sweep'", "'b'"));
  saveWorkflow(root, 'a.js', HAND_WRITTEN.replace("'sweep'", "'a'"));
  assert.deepEqual(listWorkflows(root).map((w) => [w.number, w.file]), [[1, 'a.js'], [2, 'b.js']]);

  for (const bad of ['../x.js', 'X.js', 'a.ts', '.js', 'a/b.js']) assert.equal(isWorkflowFile(bad), false, bad);
  assert.throws(() => saveWorkflow(root, '../escape.js', HAND_WRITTEN));
});
