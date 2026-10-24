/** Release inputs stay separate from the source package and its local defaults. */
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {mkdir,writeFile} from 'node:fs/promises';
import path from 'node:path';

// Reuse the workspace's directly pinned SemVer parser instead of a hand-written
// version grammar or whichever transitive version npm happens to hoist.
const requireWeb=createRequire(new URL('../../apps/web/package.json',import.meta.url));
const semver=requireWeb('semver');

export function desktopPackageConfiguration(sourcePackage,environment={}) {
  const version=environment.WA_DESKTOP_VERSION??sourcePackage.version;
  const parsed=typeof version==='string'?semver.parse(version,{loose:false}):null;
  const canonical=parsed?parsed.version+(parsed.build.length?'+'+parsed.build.join('.'):''):null;
  assert(parsed&&canonical===version,'WA_DESKTOP_VERSION 또는 apps/desktop/package.json version은 정규 SemVer여야 합니다. 예: 1.2.3 또는 1.2.3-rc.1+build.7');
  const manifestPath=environment.WA_DESKTOP_MANIFEST;
  if(manifestPath!==undefined) {
    assert(typeof manifestPath==='string'&&path.isAbsolute(manifestPath)&&path.parse(manifestPath).base&&!manifestPath.endsWith(path.sep),'WA_DESKTOP_MANIFEST는 절대 파일 경로여야 합니다.');
  }
  return {version,manifestPath,stagedPackage:{...sourcePackage,version}};
}

export function manifestExecutable(appPath,platform) {
  return platform==='darwin'
    ?path.join(appPath,'Contents','MacOS','WorkAnything')
    :path.join(appPath,platform==='win32'?'WorkAnything.exe':'WorkAnything');
}

/** Called only after packaging, executable validation and local signing finish. */
export async function recordDesktopManifest(manifest,primaryPath,additionalPath) {
  const bytes=JSON.stringify(manifest,null,2)+'\n';
  await writeFile(primaryPath,bytes,{flag:'wx'});
  if(additionalPath&&path.resolve(additionalPath)!==path.resolve(primaryPath)) {
    await mkdir(path.dirname(additionalPath),{recursive:true});
    // A release must never replace an earlier manifest under an explicit path.
    await writeFile(additionalPath,bytes,{flag:'wx'});
  }
}
