import assert from 'node:assert/strict';
import test from 'node:test';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtemp, mkdir, writeFile, readFile, rm, chmod, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';
const script = fileURLToPath(new URL('./artifact.mjs', import.meta.url));
async function fixture(t) {
  const cwd = await mkdtemp(path.join(tmpdir(), 'wa-ci-artifact-'));
  t.after(() => rm(cwd, { recursive: true, force: true }));
  const git = args => execFileSync('git', args, { cwd, stdio: 'pipe' });
  git(['init']);
  await writeFile(path.join(cwd, '.gitignore'), '.analysis/\ntarget/\napps/web/dist/\n');
  git(['add', '.gitignore']);
  git(['-c', 'user.name=Artifact Test', '-c', 'user.email=test@example.invalid', 'commit', '-m', 'fixture']);
  const run = (action, kind) => spawnSync(process.execPath, [script, action, kind], { cwd, encoding: 'utf8' });
  return { cwd, git, run };
}
async function web(cwd) {
  const dir = path.join(cwd, 'apps/web/dist');
  await mkdir(dir, { recursive: true });
  const data = '<html>complete</html>';
  await writeFile(path.join(dir, 'index.html'), data);
  await writeFile(path.join(dir, '.workanything-build.json'), JSON.stringify({ schemaVersion: 1, files: { 'index.html': { bytes: Buffer.byteLength(data), sha256: createHash('sha256').update(data).digest('hex') } } }));
}
test('web artifact preserves hidden completion marker and checks all hashes after download', async t => {
  const { cwd, run } = await fixture(t);
  await web(cwd);
  const packed = run('pack', 'web');
  assert.equal(packed.status, 0, packed.stderr);
  await rm(path.join(cwd, 'apps/web/dist'), { recursive: true });
  const unpacked = run('unpack', 'web');
  assert.equal(unpacked.status, 0, unpacked.stderr);
  assert.match(await readFile(path.join(cwd, 'apps/web/dist/index.html'), 'utf8'), /complete/);
});
test('another commit cannot consume an old build artifact', async t => {
  const { cwd, git, run } = await fixture(t);
  await web(cwd);
  assert.equal(run('pack', 'web').status, 0);
  git(['-c', 'user.name=Artifact Test', '-c', 'user.email=test@example.invalid', 'commit', '--allow-empty', '-m', 'other']);
  const rejected = run('unpack', 'web');
  assert.notEqual(rejected.status, 0);
  assert.match(rejected.stderr, /different commit/);
});
test('modified or incomplete web output cannot be uploaded', async t => {
  const { cwd, run } = await fixture(t);
  await web(cwd);
  await writeFile(path.join(cwd, 'apps/web/dist/index.html'), 'changed');
  assert.notEqual(run('pack', 'web').status, 0);
});
test('uncommitted source cannot be labeled as a clean commit artifact', async t => {
  const { cwd, run } = await fixture(t);
  await web(cwd);
  await writeFile(path.join(cwd, '.gitignore'), '.analysis/\ntarget/\napps/web/dist/\nchanged\n');
  const rejected = run('pack', 'web');
  assert.notEqual(rejected.status, 0);
  assert.match(rejected.stderr, /clean source checkout/);
});
test('Rust artifact preserves executable permissions between jobs', async t => {
  const { cwd, run } = await fixture(t);
  for (const kind of ['rust', 'services']) {
    const dir = path.join(cwd, kind === 'services' ? 'target/release' : 'target/debug');
    await mkdir(dir, { recursive: true });
    for (const name of ['wa-server', 'wa'].map(name => name + (process.platform === 'win32' ? '.exe' : ''))) {
      await writeFile(path.join(dir, name), 'fixture');
      await chmod(path.join(dir, name), 0o755);
    }
    assert.equal(run('pack', kind).status, 0);
    await rm(dir, { recursive: true });
    const unpacked = run('unpack', kind);
    assert.equal(unpacked.status, 0, unpacked.stderr);
    assert.equal(await readFile(path.join(dir, process.platform === 'win32' ? 'wa.exe' : 'wa'), 'utf8'), 'fixture');
    if (process.platform !== 'win32') assert.equal((await stat(path.join(dir, 'wa'))).mode & 0o777, 0o755);
  }
});
