/** Positive completion marker: a skipped/empty act job must never look like a pass. */
import assert from 'node:assert/strict';
import { readdir, readFile, writeFile, mkdir } from 'node:fs/promises';
import path from 'node:path';
const job = process.argv[2];
assert(['product', 'selfhost'].includes(job));
const directory = path.resolve('.analysis/product-runs');
await mkdir(directory, { recursive: true });
const candidates = [];
for (const entry of await readdir(directory, { withFileTypes: true })) {
  if (!entry.isDirectory()) continue;
  const file = path.join(directory, entry.name, job === 'product' ? 'e2e.json' : 'selfhost.json');
  try { const value = JSON.parse(await readFile(file, 'utf8')); if (value.status === 'passed' && value.cases?.length > 0 && value.cases.every(item => item.status === 'passed')) candidates.push(path.relative(process.cwd(), file)); } catch {}
}
assert(candidates.length > 0, 'Workflow has no successful real integration evidence');
await writeFile(path.join(directory, `ci-${job}-complete.json`), JSON.stringify({ schemaVersion: 1, job, completedAt: new Date().toISOString(), localAct: process.env.ACT === 'true', integrationEvidence: candidates }, null, 2) + '\n', { flag: 'wx' });
