/** Standalone CLI artifacts. Desktop keeps its own bundled server and CLI. */
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { chmod, copyFile, cp, mkdir, mkdtemp, readFile, readdir, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createHash } from 'node:crypto';
const ROOT = fileURLToPath(new URL('../../', import.meta.url));
const run = (args, cwd = ROOT) => execFileSync(args[0], args.slice(1), { cwd, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
const sha = bytes => createHash('sha256').update(bytes).digest('hex');

export async function dependencyNotices(stage) {
  const host = run(['rustc', '-vV']).match(/^host: (.+)$/m)?.[1];
  assert(host, 'Cannot identify native Rust target');
  const metadata = JSON.parse(run(['cargo', 'metadata', '--locked', '--format-version', '1', '--filter-platform', host]));
  const packages = new Map(metadata.packages.map(item => [item.id, item]));
  const nodes = new Map(metadata.resolve.nodes.map(item => [item.id, item]));
  const root = metadata.packages.find(item => item.name === 'wa-cli');
  const visited = new Set();
  const visit = id => { if (visited.has(id)) return; visited.add(id); for (const dependency of nodes.get(id)?.dependencies ?? []) visit(dependency); };
  visit(root.id);
  const entries = [];
  for (const id of visited) {
    const item = packages.get(id), source = path.dirname(item.manifest_path), name = `${item.name}-${item.version}`;
    entries.push({ name: item.name, version: item.version, license: item.license, repository: item.repository });
    const destination = path.join(stage, 'notices/licenses', name);
    const files = new Set((await readdir(source)).filter(file => /^(LICENSE|NOTICE|COPYING)/i.test(file)));
    if (item.license_file) files.add(item.license_file);
    for (const file of files) {
      const absolute = path.resolve(source, file);
      if (!(await stat(absolute)).isFile()) continue;
      await mkdir(destination, { recursive: true });
      await copyFile(absolute, path.join(destination, path.basename(file)));
    }
    if (item.license?.includes('MPL')) {
      await cp(source, path.join(stage, 'notices/third-party-source', name), { recursive: true });
    }
  }
  await mkdir(path.join(stage, 'notices'), { recursive: true });
  await writeFile(path.join(stage, 'notices/dependencies.json'), JSON.stringify(entries, null, 2) + '\n');
  await cp(path.join(ROOT, 'deploy/notices'), path.join(stage, 'notices/deploy'), { recursive: true });
}

export async function createCliArchive({ binary, output, identity, notices = dependencyNotices }) {
  const temporary = await mkdtemp(path.join(tmpdir(), 'workanything-cli-'));
  try {
    const windows = identity.target === 'win32-x64', executable = windows ? 'wa.exe' : 'wa';
    await copyFile(binary, path.join(temporary, executable));
    await chmod(path.join(temporary, executable), 0o755);
    run([path.join(temporary, executable), '--help']);
    await writeFile(path.join(temporary, 'VERSION'), identity.tag + '\n');
    await notices(temporary);
    const stem = `workanything-cli-${identity.target}`, filename = stem + (windows ? '.zip' : '.tar.gz');
    await mkdir(output, { recursive: true });
    const archive = path.join(output, filename);
    assert(!(await stat(archive).catch(() => null)), 'Refusing to overwrite an existing CLI artifact');
    if (windows) {
      // Windows includes bsdtar; zip creation preserves only the explicit CLI package contents.
      run(['tar', '-a', '-cf', archive, executable, 'VERSION', 'notices'], temporary);
    } else run(['tar', '-czf', archive, executable, 'VERSION', 'notices'], temporary);
    const bytes = await readFile(archive);
    const manifest = { schemaVersion: 1, kind: 'cli', ...identity, archive: filename, bytes: bytes.length, sha256: sha(bytes), binarySha256: sha(await readFile(binary)), validation: ['native wa --help', 'release tag and commit', 'dependency licenses and notices'], limits: ['CLI connects to an existing desktop personal owner or a configured server; it does not install a server.', 'Release version is recorded in VERSION; wa --version currently reports the Cargo development version.'] };
    await writeFile(path.join(output, stem + '.json'), JSON.stringify(manifest, null, 2) + '\n', { flag: 'wx' });
    return manifest;
  } finally { await rm(temporary, { recursive: true, force: true }); }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const identity = JSON.parse(await readFile(path.join(ROOT, '.analysis/release/state.json'), 'utf8'));
  const host = `${process.platform}-${process.arch}`;
  assert.equal(identity.target, host, 'CLI must be packaged on its native target');
  assert.equal(run(['git', 'rev-parse', 'HEAD']).trim(), identity.commit);
  assert.equal(run(['git', 'rev-parse', `refs/tags/${identity.tag}^{commit}`]).trim(), identity.commit);
  assert.equal(run(['git', 'status', '--porcelain', '--untracked-files=normal']).trim(), '', 'CLI requires a clean tagged checkout');
  const manifest = await createCliArchive({ binary: path.join(ROOT, 'target/release', process.platform === 'win32' ? 'wa.exe' : 'wa'), output: path.join(ROOT, 'dist/releases'), identity });
  console.log(`CLI artifact: ${manifest.archive}`);
}
