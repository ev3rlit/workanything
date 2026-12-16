/** Carry complete build outputs between jobs; reject another source commit before extraction. */
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { validateWebBuild } from '../../apps/web/build-ready.mjs';

const [action, kind] = process.argv.slice(2);
assert(['pack', 'unpack'].includes(action) && ['web', 'rust', 'services'].includes(kind), 'Expected pack|unpack web|rust|services');
const directory = '.analysis/ci-artifacts';
const provenance = `${directory}/${kind}-source.txt`;
const archive = `${directory}/${kind}.tar.gz`;
const binarySuffix = process.platform === 'win32' ? '.exe' : '';
const roots = kind === 'web' ? ['apps/web/dist'] : kind === 'services' ? ['target/release/wa-server', 'target/release/wa'] : ['target/debug/wa-server', 'target/debug/wa'];
if (kind !== 'web' && binarySuffix) roots.splice(0, roots.length, ...roots.map(root => root + binarySuffix));
const commit = execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim();
await mkdir(directory, { recursive: true });
if (action === 'pack') {
  assert.equal(execFileSync('git', ['status', '--porcelain', '--untracked-files=normal'], { encoding: 'utf8' }).trim(), '', 'Build artifacts require a clean source checkout');
  if (kind === 'web') await validateWebBuild('apps/web/dist');
  await writeFile(provenance, commit + '\n');
  execFileSync('tar', ['-czf', archive, provenance, ...roots]);
} else {
  const source = execFileSync('tar', ['-xOf', archive, provenance], { encoding: 'utf8' }).trim();
  assert.equal(source, commit, 'Build artifact belongs to a different commit');
  const entries = execFileSync('tar', ['-tzf', archive], { encoding: 'utf8' }).trim().split(/\r?\n/);
  for (const name of entries) {
    assert(!name.startsWith('/') && !name.includes('\\') && !name.split('/').includes('..'), 'Invalid archive path');
    assert(name === provenance || roots.some(root => name === root || (kind === 'web' && name.startsWith(root + '/'))), 'Unexpected archive member');
  }
  execFileSync('tar', ['-xzf', archive]);
  assert.equal((await readFile(provenance, 'utf8')).trim(), commit);
  if (kind === 'web') await validateWebBuild('apps/web/dist');
}
console.log(`${action} ${kind}: ${commit}`);
