/** Native macOS drag-to-Applications disk image; verify the mounted package before publication. */
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtemp, readFile, readlink, rm, symlink } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
const [app, output] = process.argv.slice(2);
assert.equal(process.platform, 'darwin', 'DMG creation requires macOS');
assert(app && output, 'Expected app path and output DMG path');
const run = args => execFileSync(args[0], args.slice(1), { stdio: 'inherit' });
const stage = await mkdtemp(path.join(tmpdir(), 'workanything-dmg-'));
const mount = await mkdtemp(path.join(tmpdir(), 'workanything-dmg-mount-'));
let attached = false;
try {
  // ditto preserves bundle symlinks, extended attributes and code-signature resources.
  run(['ditto', app, path.join(stage, 'WorkAnything.app')]);
  await symlink('/Applications', path.join(stage, 'Applications'));
  run(['hdiutil', 'create', '-volname', 'WorkAnything', '-srcfolder', stage, '-format', 'UDZO', '-fs', 'HFS+', output]);
  run(['hdiutil', 'verify', output]);
  run(['hdiutil', 'attach', '-readonly', '-nobrowse', '-mountpoint', mount, output]);
  attached = true;
  assert.equal(await readlink(path.join(mount, 'Applications')), '/Applications');
  const bundle = path.join(mount, 'WorkAnything.app');
  run(['codesign', '--verify', '--deep', '--strict', bundle]);
  const info = await readFile(path.join(bundle, 'Contents/Info.plist'));
  assert(info.length > 0, 'Mounted image has no app metadata');
  for (const name of ['wa', 'wa-server']) run([path.join(bundle, 'Contents/Resources/bin', name), '--help']);
  console.log('DMG verified: signed bundle, Applications link, embedded server/CLI execution');
} finally {
  try { if (attached) run(['hdiutil', 'detach', mount]); }
  finally { await rm(stage, { recursive: true, force: true }); await rm(mount, { recursive: true, force: true }); }
}
