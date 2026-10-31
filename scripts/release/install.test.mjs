import assert from 'node:assert/strict';
import test from 'node:test';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtemp, mkdir, readFile, writeFile, chmod, rm, copyFile } from 'node:fs/promises';
import path from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';
const installer = fileURLToPath(new URL('../../install.sh', import.meta.url));
const unix = { skip: process.platform === 'win32' };
async function fixture(t, kernel = 'Darwin', arch = 'arm64') {
  const root = await mkdtemp(path.join(tmpdir(), 'wa-installer-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const tools = path.join(root, 'tools'), assets = path.join(root, 'assets'), stage = path.join(root, 'stage'), home = path.join(root, "user's home");
  for (const dir of [tools, assets, stage, home, path.join(stage, 'notices')]) await mkdir(dir, { recursive: true });
  if (process.env.WA_INSTALL_TEST_BINARY) await copyFile(process.env.WA_INSTALL_TEST_BINARY, path.join(stage, 'wa'));
  else await writeFile(path.join(stage, 'wa'), '#!/bin/sh\necho WorkAnything\n');
  await chmod(path.join(stage, 'wa'), 0o755);
  await writeFile(path.join(stage, 'VERSION'), 'v1.2.3\n');
  await writeFile(path.join(stage, 'notices/NOTICE'), 'fixture notice');
  const target = kernel === 'Darwin' ? (arch === 'arm64' ? 'darwin-arm64' : 'darwin-x64') : 'linux-x64';
  const archive = `workanything-cli-${target}.tar.gz`, archivePath = path.join(assets, archive);
  execFileSync('tar', ['-czf', archivePath, 'wa', 'VERSION', 'notices'], { cwd: stage });
  const checksum = createHash('sha256').update(await readFile(archivePath)).digest('hex');
  await writeFile(path.join(assets, 'SHA256SUMS'), `${checksum}  ${archive}\n`);
  await writeFile(path.join(tools, 'curl'), '#!/bin/sh\nwhile [ "$#" -gt 0 ]; do case "$1" in -o) output=$2; shift 2 ;; https://*) url=$1; shift ;; *) shift ;; esac; done\nprintf "%s\\n" "$url" >> "$WA_FIXTURE/requests"\ncp "$WA_FIXTURE/assets/${url##*/}" "$output"\n');
  await writeFile(path.join(tools, 'uname'), '#!/bin/sh\nif [ "$1" = -s ]; then echo "$WA_KERNEL"; else echo "$WA_ARCH"; fi\n');
  for (const name of ['curl', 'uname']) await chmod(path.join(tools, name), 0o755);
  const env = { ...process.env, HOME: home, SHELL: '/bin/zsh', PATH: `${tools}:${process.env.PATH}`, WA_FIXTURE: root, WA_KERNEL: kernel, WA_ARCH: arch };
  const run = (...args) => spawnSync('sh', [installer, ...args], { env, encoding: 'utf8' });
  return { root, home, assets, archivePath, env, run };
}
test('installer selects macOS ARM64/Intel and Linux x64 assets', unix, async t => {
  for (const [kernel, arch] of [['Darwin', 'arm64'], ['Darwin', 'x86_64'], ['Linux', 'x86_64']]) {
    const f = await fixture(t, kernel, arch), result = f.run('--version', 'v1.2.3', '--no-modify-path');
    assert.equal(result.status, 0, result.stderr);
    assert.equal(await readFile(path.join(f.home, '.local/bin/.workanything-cli/VERSION'), 'utf8'), 'v1.2.3\n');
    assert.equal(spawnSync(path.join(f.home, '.local/bin/wa'), ['--help']).status, 0);
    assert.match(await readFile(path.join(f.root, 'requests'), 'utf8'), /releases\/download\/v1.2.3/);
  }
});
test('PATH update is idempotent and handles spaces and apostrophes in the home directory', unix, async t => {
  const f = await fixture(t);
  for (let i = 0; i < 2; i++) { const result = f.run(); assert.equal(result.status, 0, result.stderr); }
  const profile = await readFile(path.join(f.home, '.zshrc'), 'utf8');
  assert.equal(profile.split('\n').filter(line => line.startsWith('export PATH=')).length, 1);
  const sourced = spawnSync('sh', ['-c', '. "$HOME/.zshrc"; command -v wa'], { env: f.env, encoding: 'utf8' });
  assert.equal(sourced.status, 0, sourced.stderr);
  assert.equal(sourced.stdout.trim(), path.join(f.home, '.local/bin/wa'));
  assert.match(await readFile(path.join(f.root, 'requests'), 'utf8'), /releases\/latest\/download/);
});
test('checksum failure preserves the installed executable', unix, async t => {
  const f = await fixture(t);
  assert.equal(f.run('--no-modify-path').status, 0);
  const binary = path.join(f.home, '.local/bin/wa'), before = await readFile(binary);
  await writeFile(f.archivePath, 'corrupted download');
  const failed = f.run('--no-modify-path');
  assert.notEqual(failed.status, 0);
  assert.match(failed.stderr, /checksum mismatch/);
  assert.deepEqual(await readFile(binary), before);
});
test('another wa executable is preserved unless replacement is explicitly requested', unix, async t => {
  const f = await fixture(t), binary = path.join(f.home, '.local/bin/wa');
  await mkdir(path.dirname(binary), { recursive: true });
  await writeFile(binary, 'another tool');
  const rejected = f.run('--no-modify-path');
  assert.notEqual(rejected.status, 0);
  assert.equal(await readFile(binary, 'utf8'), 'another tool');
  assert.equal(f.run('--no-modify-path', '--force').status, 0);
});
test('unsupported architecture and malformed versions fail before downloading', unix, async t => {
  const f = await fixture(t, 'Linux', 'aarch64');
  assert.notEqual(f.run().status, 0);
  assert.notEqual(f.run('--version', 'v1.2.3/../../other').status, 0);
});
test('pinned version mismatch is rejected before installation', unix, async t => {
  const f = await fixture(t);
  const rejected = f.run('--version', 'v2.0.0', '--no-modify-path');
  assert.notEqual(rejected.status, 0);
  assert.match(rejected.stderr, /version mismatch/);
});
