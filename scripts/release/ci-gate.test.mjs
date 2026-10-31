import assert from 'node:assert/strict';
import test from 'node:test';
import { requireChecks } from './ci-gate.mjs';
const repository = 'owner/repo', commit = 'a'.repeat(40);
const run = { id: 12, head_sha: commit, head_branch: 'main', event: 'push', path: '.github/workflows/check.yml', head_repository: { full_name: repository }, status: 'completed', conclusion: 'success', html_url: 'https://example.test/12' };
const check = (runs, extra = {}) => requireChecks({ repository, commit, get: async () => ({ workflow_runs: runs }), timeoutMs: 0, ...extra });

test('accepts successful checks for the exact commit', async () => {
  assert.equal((await check([run])).id, 12);
});
test('rejects another commit, PR, fork, branch or workflow even when successful', async () => {
  for (const change of [{ head_sha: 'b'.repeat(40) }, { event: 'pull_request' }, { head_repository: { full_name: 'fork/repo' } }, { head_branch: 'other' }, { path: '.github/workflows/other.yml' }]) {
    await assert.rejects(check([{ ...run, ...change }]), /Timed out/);
  }
});
test('a newer failure cannot be hidden by an older success', async () => {
  await assert.rejects(check([run, { ...run, id: 13, conclusion: 'failure' }]), /Product checks failed/);
});
test('cancelled and skipped runs cannot authorize publication', async () => {
  for (const conclusion of ['cancelled', 'skipped', 'neutral', 'timed_out']) await assert.rejects(check([{ ...run, conclusion }]), /Product checks failed/);
});
test('waits for the latest in-progress run instead of accepting stale success', async () => {
  let calls = 0, time = 0;
  const selected = await check([], { timeoutMs: 2, now: () => time, sleep: async () => { time++; },
    get: async () => ({ workflow_runs: [run, { ...run, id: 13, status: calls++ ? 'completed' : 'in_progress' }] }) });
  assert.equal(selected.id, 13);
});
test('publication rechecks the selected run and rejects changed identity or state', async () => {
  assert.equal((await check([], { runId: '12', get: async () => run })).id, 12);
  for (const change of [{ head_sha: 'b'.repeat(40) }, { status: 'in_progress' }, { conclusion: 'failure' }]) {
    await assert.rejects(check([], { runId: '12', get: async () => ({ ...run, ...change }) }));
  }
});
test('missing checks and pending checks time out without permission to publish', async () => {
  await assert.rejects(check([]), /Timed out/);
  await assert.rejects(check([{ ...run, status: 'queued' }]), /Timed out/);
});
