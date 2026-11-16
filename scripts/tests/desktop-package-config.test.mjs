import assert from 'node:assert/strict';
import {mkdtemp,readFile,rm,writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import test from 'node:test';
import {desktopPackageConfiguration,manifestExecutable,recordDesktopManifest} from '../dev/desktop-package-config.mjs';
import {LinuxApp} from '../../node_modules/@electron/packager/dist/linux.js';

test('local default version and staged release version leave the source package unchanged',()=>{
  const source={name:'@workanything/desktop',version:'0.1.0',main:'main.cjs'};
  assert.equal(desktopPackageConfiguration(source).version,'0.1.0');
  const release=desktopPackageConfiguration(source,{WA_DESKTOP_VERSION:'1.2.3-rc.1+build.007'});
  assert.equal(release.version,'1.2.3-rc.1+build.007');
  assert.equal(release.stagedPackage.version,release.version);
  assert.equal(source.version,'0.1.0');
  assert.equal(release.stagedPackage.main,'main.cjs');
  assert.notEqual(release.stagedPackage,source);
});

test('release input rejects noncanonical, malformed or missing SemVer before packaging',()=>{
  for(const version of ['', '1.2', 'v1.2.3', '01.2.3', '1.2.3-rc.01', '1.2.3\n', ' 1.2.3', '1.2.3;echo unexpected'])
    assert.throws(()=>desktopPackageConfiguration({version:'0.1.0'},{WA_DESKTOP_VERSION:version}),/SemVer/);
  assert.throws(()=>desktopPackageConfiguration({}),/SemVer/);
  assert.throws(()=>desktopPackageConfiguration({version:1}),/SemVer/);
});

test('explicit release manifest must be an absolute file path',()=>{
  for(const value of ['', 'relative.json', path.parse(process.cwd()).root])
    assert.throws(()=>desktopPackageConfiguration({version:'0.1.0'},{WA_DESKTOP_MANIFEST:value}),/절대 파일 경로/);
  const target=path.join(tmpdir(),'workanything-release','manifest.json');
  assert.equal(desktopPackageConfiguration({version:'0.1.0'},{WA_DESKTOP_MANIFEST:target}).manifestPath,target);
});

test('manifest executable matches the installed Packager Linux default and host platform names',()=>{
  const linux=new LinuxApp({name:'WorkAnything',platform:'linux',arch:'x64'},'unused-test-template');
  assert.equal(linux.newElectronName,'WorkAnything');
  assert.equal(manifestExecutable('/package','linux'),path.join('/package',linux.newElectronName));
  assert.equal(manifestExecutable('/package','win32'),path.join('/package','WorkAnything.exe'));
  assert.equal(manifestExecutable('/package/WorkAnything.app','darwin'),path.join('/package/WorkAnything.app','Contents','MacOS','WorkAnything'));
});

test('completed manifest is duplicated exactly to its explicit path without overwriting an existing release',async()=>{
  const folder=await mkdtemp(path.join(tmpdir(),'wa-package-config-'));
  try{
    const primary=path.join(folder,'desktop-build.json'),extra=path.join(folder,'release','exact.json'),manifest={schemaVersion:1,version:'1.2.3',appPath:'/owned/package',executable:'/owned/package/WorkAnything'};
    await recordDesktopManifest(manifest,primary,extra);
    assert.equal(await readFile(extra,'utf8'),await readFile(primary,'utf8'));
    assert.deepEqual(JSON.parse(await readFile(extra,'utf8')),manifest);
    const next=path.join(folder,'next.json');
    await assert.rejects(recordDesktopManifest({...manifest,version:'2.0.0'},next,extra),{code:'EEXIST'});
    assert.equal(JSON.parse(await readFile(extra,'utf8')).version,'1.2.3');
    const single=path.join(folder,'single.json');
    await recordDesktopManifest(manifest,single,single);
    assert.deepEqual(JSON.parse(await readFile(single,'utf8')),manifest);
  }finally{await rm(folder,{recursive:true,force:true});}
});


test('staged desktop package supplies Windows Packager company metadata',async()=>{
  const {getMetadataFromPackageJSON}=await import('../../node_modules/@electron/packager/dist/infer.js');
  const source=JSON.parse(await readFile(new URL('../../apps/desktop/package.json',import.meta.url),'utf8'));
  const {stagedPackage}=desktopPackageConfiguration(source,{WA_DESKTOP_VERSION:'0.1.0-rc.8'});
  const folder=await mkdtemp(path.join(tmpdir(),'wa-windows-metadata-'));
  try{
    await writeFile(path.join(folder,'package.json'),JSON.stringify(stagedPackage));
    const metadata=await getMetadataFromPackageJSON(['win32'],{dir:folder,name:'WorkAnything',appVersion:stagedPackage.version,electronVersion:'44.9.2'},folder);
    assert.equal(metadata.win32metadata.CompanyName,'ev3rlit');
  }finally{await rm(folder,{recursive:true,force:true});}
});
