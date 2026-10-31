/** Publication requires successful main-branch checks for the exact tagged commit. */
import assert from 'node:assert/strict';
import { appendFile } from 'node:fs/promises';
import { execFileSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';

export function trustedRun(run, { repository, commit }) {
  return run.head_sha === commit && run.head_branch === 'main' &&
    run.event === 'push' && run.path === '.github/workflows/check.yml' &&
    run.head_repository?.full_name?.toLowerCase() === repository.toLowerCase();
}

export async function requireChecks({ repository, commit, runId, get, sleep = ms => new Promise(resolve => setTimeout(resolve, ms)), now = Date.now, timeoutMs = 90 * 60 * 1000 }) {
  assert.match(repository, /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/);
  assert.match(commit, /^[a-f0-9]{40}$/);
  if (runId !== undefined) assert.match(String(runId), /^[1-9][0-9]*$/);
  const deadline = now() + timeoutMs;
  let previous;
  do {
    const run = runId !== undefined
      ? await get(`repos/${repository}/actions/runs/${runId}`)
      : (await get(`repos/${repository}/actions/workflows/check.yml/runs?event=push&branch=main&head_sha=${commit}&per_page=100`))
        .workflow_runs.filter(item => trustedRun(item, { repository, commit })).sort((a, b) => b.id - a.id)[0];
    if (run) {
      assert(trustedRun(run, { repository, commit }), 'CI run does not match the repository, main branch, workflow and tagged commit');
      if (run.status === 'completed') {
        assert.equal(run.conclusion, 'success', `Product checks failed: ${run.html_url}`);
        return run;
      }
    }
    assert(runId === undefined, 'Selected CI run is no longer successfully completed');
    const status = run ? `${run.id}: ${run.status}` : 'waiting for main push checks';
    if (status !== previous) console.log(status);
    previous = status;
    if (now() >= deadline) break;
    await sleep(Math.min(15000, deadline - now()));
  } while (now() <= deadline);
  throw Error(`Timed out waiting for Product checks for ${commit}; push this commit to main or rerun its failed checks`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const commit = execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim();
  const run = await requireChecks({ repository: process.env.GITHUB_REPOSITORY, commit, runId: process.argv[2] ?? process.env.WA_RELEASE_CHECK_RUN_ID,
    get: async endpoint => JSON.parse(execFileSync('gh', ['api', endpoint], { encoding: 'utf8', timeout: 30000 })) });
  console.log(`Product checks succeeded for ${commit}: ${run.html_url}`);
  if (process.env.GITHUB_OUTPUT) await appendFile(process.env.GITHUB_OUTPUT, `run-id=${run.id}\n`);
}
