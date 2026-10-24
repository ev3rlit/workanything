#!/usr/bin/env node
/** Separate diagnostic artifact from a completed bundle; never edit product sources/dist. */
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { cp, lstat, mkdir, readFile, readdir, readlink, realpath, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import vm from 'node:vm';
import { createPackage, extractAll, extractFile, getRawHeader, listPackage } from '@electron/asar';
import { packager } from '@electron/packager';

const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'../..'),execute=promisify(execFile);
const sha=bytes=>createHash('sha256').update(bytes).digest('hex');
const expectedMainSha='e15c4dc9bec3c3f42c85b4d55bc73d5b638a408681af9210d4e48b2d1e45fafe';

// Insertion-only blocks are removable byte-for-byte. Original statements,
// callbacks, conditions, timers, default answers and method calls are untouched.
export function injectQuitTrace(original) {
  assert.equal(sha(original),expectedMainSha,'Unknown product main: review anchors before diagnostic packaging');
  let source=original;const insertions=[];
  const insert=(label,anchor,body,before=false)=>{
    assert.equal(source.split(anchor).length-1,1,`Ambiguous/missing trace anchor: ${label}`);
    const block=`// WA_QUIT_TRACE_BEGIN:${label}\n${body}\n// WA_QUIT_TRACE_END:${label}\n`;
    source=source.replace(anchor,before?block+anchor:anchor+block);insertions.push({label,anchorSha256:sha(anchor),insertedBytes:Buffer.byteLength(block)});
  };
  const after=(...args)=>insert(...args),before=(...args)=>insert(...args,true);
  after('helper','const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));\n',`
const quitTraceEnabled = testMode && process.env.WA_DESKTOP_QUIT_TRACE === "1" &&
  !!process.env.WA_DESKTOP_TEST_PROFILE && path.resolve(process.env.WA_DESKTOP_TEST_PROFILE) === userData &&
  path.basename(userData) === "profile" && path.basename(path.dirname(userData)).startsWith("wa-gpu-quit-");
let quitTraceSequence = 0, quitTraceRequests = 0, quitTraceStops = 0, quitTraceBeforeQuits = 0;
function quitTrace(event, details = {}) {
  if (!quitTraceEnabled || quitTraceSequence >= 512) return;
  try {
    const read = callback => { try { return callback(); } catch { return null; } };
    require("node:fs").writeSync(2, "[WA_QUIT_TRACE]" + JSON.stringify({ event, sequence: ++quitTraceSequence, at: Date.now(), pid: process.pid,
      requestSequence: quitTraceRequests, stopSequence: quitTraceStops, beforeQuitSequence: quitTraceBeforeQuits,
      quitting, quitReady, stopping, serverPid: server?.pid ?? null,
      serverExitCode: server?.exitCode ?? null, mainPresent: !!mainWindow,
      mainDestroyed: read(() => mainWindow?.isDestroyed() ?? true), settingsPresent: !!settingsWindow,
      windowCount: read(() => BrowserWindow.getAllWindows().length), resourceTypes: process.getActiveResourcesInfo().slice(0,64), ...details }) + "\\n");
  } catch {}
}
function quitTraceStatus(status, queryCompleted) {
  return { queryCompleted, statusPresent: !!status, guardWouldWarn: /저장 중|오프라인|로컬에/.test(status),
    offline: /오프라인/.test(status), saving: /저장 중/.test(status), serverSaved: /서버에 저장됨/.test(status),
    deviceStored: /기기에 저장됨/.test(status), deviceBusy: /기기 저장 중/.test(status) };
}
if (quitTraceEnabled) {
  quitTrace("trace-enabled");
  for (const event of ["will-quit", "quit"]) app.on(event, (value, code) => quitTrace(event, { defaultPreventedAtObserver: !!value.defaultPrevented, code }));
  process.once("beforeExit", code => quitTrace("node-before-exit", { code }));
  process.once("exit", code => quitTrace("node-exit", { code }));
  app.on("render-process-gone", (_event, contents, value) => quitTrace("render-process-gone", { webContentsId: contents.id, reason: value.reason, exitCode: value.exitCode }));
  app.on("child-process-gone", (_event, value) => quitTrace("child-process-gone", { type: value.type, reason: value.reason, exitCode: value.exitCode }));
  app.on("browser-window-created", (_event, window) => {
    const windowId=window.id;
    quitTrace("window-created", { windowId });
    window.on("close", event => quitTrace("window-close-observer", { windowId, defaultPreventedAtObserver: event.defaultPrevented }));
    window.on("closed", () => quitTrace("window-closed-observer", { windowId }));
    window.webContents.on("destroyed", () => quitTrace("webcontents-destroyed", { windowId }));
    window.webContents.on("will-prevent-unload", () => quitTrace("will-prevent-unload", { windowId }));
  });
}`);
  after('stop-start','async function stopServer() {\n','  const quitTraceStopId = quitTraceEnabled ? ++quitTraceStops : null;\n  quitTrace("stop-server-start", { stopId: quitTraceStopId });');
  after('child-exit-observer','  const child = server;\n','  if (quitTraceEnabled) child.once("exit", (code, signal) => quitTrace("server-child-exit", { stopId: quitTraceStopId, childPid: child.pid, code, signal }));');
  after('child-eof','  child.stdin.end();\n','  quitTrace("server-child-stdin-ended", { stopId: quitTraceStopId, childPid: child.pid });');
  after('stop-done','  stopping = false;\n','  quitTrace("stop-server-done", { stopId: quitTraceStopId, childPid: child.pid, code: child.exitCode, signal: child.signalCode });');
  after('main-closed','  mainWindow.on("closed", () => {\n','    quitTrace("main-window-closed");');
  after('main-close','  mainWindow.on("close", (event) => {\n','    quitTrace("main-window-close", { defaultPreventedAtHandler: event.defaultPrevented });');
  after('main-close-prevented','    if (quitting) return;\n    event.preventDefault();\n','    quitTrace("main-window-close-prevented");');
  const requestPrefix='async function requestQuit() {\n  if (quitting) return;\n  let status = "";\n';
  after('query-start',requestPrefix,'  let quitTraceQueryCompleted = false;\n  quitTrace("save-query-start", { requestId: quitTraceRequestId });');
  after('request-start','async function requestQuit() {\n','  const quitTraceRequestId = quitTraceEnabled ? ++quitTraceRequests : null;\n  quitTrace("request-quit-start", { requestId: quitTraceRequestId });');
  after('query-completed','    status = await mainWindow?.webContents.executeJavaScript(\n      "document.querySelector(\'.save-status\')?.textContent || \'\'",\n    );\n','    quitTraceQueryCompleted = true;');
  const dialogAnchor='    const answer = await dialog.showMessageBox(mainWindow, {\n      type: "warning",\n      message: "아직 서버에 반영되지 않은 변경이 있습니다.",\n';
  before('query-result','  if (/저장 중|오프라인|로컬에/.test(status)) {\n'+dialogAnchor,'  quitTrace("save-query-result", { requestId: quitTraceRequestId, ...quitTraceStatus(status, quitTraceQueryCompleted) });');
  before('dialog-open',dialogAnchor,'    quitTrace("save-guard-dialog-open", { requestId: quitTraceRequestId });');
  before('dialog-response','    if (answer.response === 0) return;\n','    quitTrace("save-guard-dialog-result", { requestId: quitTraceRequestId, response: answer.response });');
  before('request-accepted','  app.quit();\n}\nasync function unloadMain() {\n','  quitTrace("request-quit-accepted", { requestId: quitTraceRequestId });');
  after('before-quit','app.on("before-quit", (event) => {\n','  const quitTraceBeforeId = quitTraceEnabled ? ++quitTraceBeforeQuits : null;\n  quitTrace("before-quit", { beforeQuitId: quitTraceBeforeId, defaultPreventedAtHandler: event.defaultPrevented });');
  after('before-quit-prevented','  if (quitReady) return;\n  event.preventDefault();\n','  quitTrace("before-quit-prevented", { beforeQuitId: quitTraceBeforeId });');
  after('stop-finally','  void stopServer().finally(() => {\n','    quitTrace("before-quit-stop-finally", { beforeQuitId: quitTraceBeforeId });');
  after('ready','    quitReady = true;\n','    quitTrace("quit-ready", { beforeQuitId: quitTraceBeforeId });');
  const stripped=source.replace(/\/\/ WA_QUIT_TRACE_BEGIN:([^\n]+)\n[\s\S]*?\/\/ WA_QUIT_TRACE_END:\1\n/g,'');
  assert.equal(stripped,original,'Removing diagnostic insertion blocks must reproduce the original main exactly');
  new vm.Script(`(function(require,module,exports,__filename,__dirname){\n${source}\n})`,{filename:'diagnostic-main.cjs'});
  return {source,insertions};
}

async function fileSha(file){const hash=createHash('sha256');for await(const chunk of createReadStream(file))hash.update(chunk);return hash.digest('hex');}
async function inventory(directory){
  const values={};
  async function walk(current){for(const entry of(await readdir(current)).sort()){
    const file=path.join(current,entry),key=path.relative(directory,file),value=await lstat(file);
    if(value.isSymbolicLink())values[key]={type:'symlink',target:await readlink(file)};
    else if(value.isDirectory())await walk(file);
    else{assert(value.isFile(),'Unexpected special file in diagnostic input');values[key]={type:'file',bytes:value.size,mode:value.mode&0o777,sha256:await fileSha(file)};}
  }}await walk(directory);return values;
}
async function command(binary,args){const result=await execute(binary,args,{cwd:root,timeout:120000,maxBuffer:2*1024*1024});return {stdout:result.stdout,stderr:result.stderr};}
async function latestManifest(){for(const name of(await readdir(path.join(root,'apps/desktop/dist'))).sort().reverse()){
  const file=path.join(root,'apps/desktop/dist',name,'desktop-build.json');try{const value=JSON.parse(await readFile(file));if(!value.diagnosticOnly)return file;}catch{}
}throw Error('A completed normal desktop package is required');}

export async function buildTracePackage(){
  assert.equal(process.platform,'darwin');
  const manifestPath=path.resolve(process.env.WA_DESKTOP_MANIFEST??await latestManifest()),originalBytes=await readFile(manifestPath),original=JSON.parse(originalBytes);
  assert(!original.diagnosticOnly,'Recursive diagnostic packaging is forbidden');
  assert.equal(original.platform,'darwin');assert.equal(original.arch,process.arch);assert.equal(original.electron,'44.9.2');assert.equal(original.packager,'20.3.0');
  const originalApp=await realpath(original.appPath);assert(originalApp.startsWith(path.join(root,'apps/desktop/dist')+path.sep),'Only a completed own normal bundle is accepted');
  const run=path.join(root,'.analysis/product-runs',`${new Date().toISOString().replace(/[:.]/g,'-')}-desktop-quit-trace-package-${randomUUID().slice(0,8)}`);
  await mkdir(run,{recursive:true,mode:0o700});
  const report={schemaVersion:1,status:'running',diagnosticOnly:true,startedAt:new Date().toISOString(),original:{manifest:path.relative(root,manifestPath),manifestSha256:sha(originalBytes),builtAt:original.builtAt},sourceHashes:{},steps:[]};
  const manifest=path.join(run,'diagnostic-desktop-build.json');
  try {
    for(const file of ['scripts/tests/desktop-quit-trace-package.mjs','node_modules/@electron/asar/lib/asar.js','node_modules/@electron/packager/dist/platform.js','node_modules/@electron/packager/dist/mac.js'])report.sourceHashes[file]=await fileSha(path.join(root,file));
    const installedAsar=JSON.parse(await readFile(path.join(root,'node_modules/@electron/asar/package.json'))),installedPackager=JSON.parse(await readFile(path.join(root,'node_modules/@electron/packager/package.json')));
    assert.equal(installedAsar.version,'4.3.1');assert.equal(installedPackager.version,original.packager);
    report.libraries={asar:{version:installedAsar.version,license:installedAsar.license},packager:{version:installedPackager.version,license:installedPackager.license}};
    report.original.signature=await command('/usr/bin/codesign',['--verify','--deep','--strict',originalApp]);
    const before=await inventory(originalApp),baseline=path.join(run,'baseline/WorkAnything.app');
    await cp(originalApp,baseline,{recursive:true,force:false,errorOnExist:true,verbatimSymlinks:true,preserveTimestamps:true});
    assert.deepEqual(await inventory(baseline),before,'Private baseline copy differs from the original bundle');
    const sourceDir=path.join(run,'extracted-app'),resources=path.join(baseline,'Contents/Resources'),asar=path.join(resources,'app.asar');
    for(const name of listPackage(asar)){assert(!name.split(/[\\/]/).includes('..'),'Unsafe asar path');}
    extractAll(asar,sourceDir);
    const appFiles=await inventory(sourceDir),mainPath=path.join(sourceDir,'main.cjs'),main=await readFile(mainPath,'utf8');
    assert.equal(sha(main),original.sources['apps/desktop/main.cjs']);
    const traced=injectQuitTrace(main);await writeFile(path.join(run,'main.original.cjs'),main,{flag:'wx'});await writeFile(mainPath,traced.source);await writeFile(path.join(run,'main.diagnostic.cjs'),traced.source,{flag:'wx'});
    const patchedFiles=await inventory(sourceDir);for(const key of Object.keys(appFiles))if(key!=='main.cjs')assert.deepEqual(patchedFiles[key],appFiles[key],`Unexpected extracted payload change: ${key}`);
    assert.deepEqual(Object.keys(patchedFiles),Object.keys(appFiles));
    let diff;try{diff=await execute('/usr/bin/diff',['-u','--label','original/main.cjs','--label','diagnostic/main.cjs',path.join(run,'main.original.cjs'),mainPath],{maxBuffer:1024*1024});}catch(error){assert.equal(error.code,1);diff=error;}
    await writeFile(path.join(run,'sourcepatch.diff'),diff.stdout,{flag:'wx'});
    assert(!diff.stdout.split('\n').some(line=>line.startsWith('-')&&!line.startsWith('---')),'Insertion-only patch unexpectedly deletes an original line');
    const patchedAsar=path.join(run,'trace-app.asar');await createPackage(sourceDir,patchedAsar);
    const restored=path.join(run,'repacked-app-check');extractAll(patchedAsar,restored);assert.deepEqual(await inventory(restored),patchedFiles,'ASAR roundtrip changed payload');
    const originalPlist=JSON.parse((await command('/usr/bin/plutil',['-convert','json','-o','-',path.join(baseline,'Contents/Info.plist')])).stdout);
    const resourcesToCopy=['bin','web','skills','notices','icon.png'].map(name=>path.join(resources,name));
    for(const file of resourcesToCopy)await lstat(file);
    const paths=await packager({dir:sourceDir,prebuiltAsar:patchedAsar,name:'WorkAnything',productName:'WorkAnything',appBundleId:originalPlist.CFBundleIdentifier,appVersion:originalPlist.CFBundleShortVersionString,
      platform:'darwin',arch:original.arch,electronVersion:original.electron,out:path.join(run,'diagnostic'),overwrite:false,
      icon:path.join(resources,'electron.icns'),extraResource:resourcesToCopy,download:{cacheRoot:path.join(root,'.cache/electron')},asarIntegrityDigest:true,
      extendInfo:{NSHighResolutionCapable:originalPlist.NSHighResolutionCapable,LSMinimumSystemVersion:originalPlist.LSMinimumSystemVersion}});
    assert.equal(paths.length,1);const appPath=path.join(paths[0],'WorkAnything.app'),executable=path.join(appPath,'Contents/MacOS/WorkAnything'),newResources=path.join(appPath,'Contents/Resources');
    const newAsar=path.join(newResources,'app.asar');assert.equal(await fileSha(newAsar),await fileSha(patchedAsar));assert.equal(extractFile(newAsar,'main.cjs').toString(),traced.source);
    for(const name of ['bin','web','skills','notices'])assert.deepEqual(await inventory(path.join(newResources,name)),await inventory(path.join(resources,name)),`Original ${name} payload changed`);
    for(const name of ['icon.png','electron.icns'])assert.equal(await fileSha(path.join(newResources,name)),await fileSha(path.join(resources,name)),`Original ${name} changed`);
    const newPlist=JSON.parse((await command('/usr/bin/plutil',['-convert','json','-o','-',path.join(appPath,'Contents/Info.plist')])).stdout),integrity=newPlist.ElectronAsarIntegrity;
    assert.deepEqual(integrity,{'Resources/app.asar':{algorithm:'SHA256',hash:sha(getRawHeader(newAsar).headerString)}},'Packager ASAR integrity mismatch');
    const oldMetadata={...originalPlist},newMetadata={...newPlist};delete oldMetadata.ElectronAsarIntegrity;delete newMetadata.ElectronAsarIntegrity;
    assert.deepEqual(newMetadata,oldMetadata,'Unexpected app metadata change beyond ASAR integrity');
    await command('/usr/bin/codesign',['--force','--deep','--sign','-',appPath]);
    report.signature=await command('/usr/bin/codesign',['--verify','--deep','--strict',appPath]);
    const after=await inventory(appPath),changes=[];
    for(const key of [...new Set([...Object.keys(before),...Object.keys(after)])].sort())if(JSON.stringify(before[key])!==JSON.stringify(after[key])){
      const permitted=key==='Contents/Resources/app.asar'||key==='Contents/Info.plist'||key.includes('/_CodeSignature/')||key==='Contents/MacOS/WorkAnything'||key.startsWith('Contents/Frameworks/');
      assert(permitted,`Unexpected diagnostic bundle change: ${key}`);changes.push({file:key,before:before[key]??null,after:after[key]??null,category:key.endsWith('app.asar')?'trace-main ASAR':key.endsWith('Info.plist')?'ASAR integrity metadata':key.includes('/_CodeSignature/')?'regenerated signature':'Electron runtime/signature regenerated by official packager'});
    }
    await writeFile(path.join(run,'bundle-file-comparison.json'),JSON.stringify({baseline:before,diagnostic:after,changes},null,2)+'\n',{flag:'wx'});
    assert.deepEqual(await inventory(originalApp),before,'Original normal bundle changed during diagnostic packaging');
    assert.deepEqual(await inventory(baseline),before,'Private baseline changed during packaging');
    Object.assign(report,{status:'passed',builtAt:new Date().toISOString(),appPath,executable,platform:'darwin',arch:original.arch,electron:original.electron,packager:original.packager,rustProfile:original.rustProfile,
      localSignature:'adhoc',sources:{...original.sources,'apps/desktop/main.cjs':sha(traced.source)},web:original.web,
      originalMainSha256:sha(main),diagnosticMainSha256:sha(traced.source),sourcePatchSha256:await fileSha(path.join(run,'sourcepatch.diff')),insertions:traced.insertions,
      originalBundleUnchanged:true,baselineCopyUnchanged:true,originalPayloadPreserved:['bin','web','skills','notices','icon.png','electron.icns','all ASAR entries except main.cjs'],bundleChangedFileCount:changes.length,
      traceActivation:'Existing testMode + explicit private profile named profile below wa-gpu-quit-* + WA_DESKTOP_QUIT_TRACE=1. Structured stderr contains only generic status flags/codes/PIDs/resource types; no credential/URL/document body.',
      traceLifetime:'At most512 synchronous stderr events per process, first64 generic resource types per event. Node beforeExit/exit observers run once. The spawning fixture continuously drains stderr; logger schedules no timer/microtask/async I/O and ignores log failures.',
      integrity:{original:originalPlist.ElectronAsarIntegrity,diagnostic:integrity,method:'Official @electron/packager prebuiltAsar flow regenerates plist and framework integrity digest. No direct Mach-O modification or integrity disabling.'},
      limits:['Diagnostic artifact only, excluded from apps/desktop/dist and normal latest package selection. Not a release or a product shutdown fix.','Runtime framework/ASAR metadata and signatures are regenerated by the same installed official packager/Electron version; exact changed-file inventory is preserved.','Logging has observer overhead. No original statement removed; stripping insertion blocks reproduces the original main byte-for-byte. Original code branches/timeouts/method calls stay intact.','Package construction/signature verification is not an actual GUI/quit test. No OS input/permissions/native capture support claim.']});
  }catch(error){report.status='failed';report.error=error.stack;process.exitCode=1;}
  finally{report.finishedAt=new Date().toISOString();await writeFile(manifest,JSON.stringify(report,null,2)+'\n',{flag:'wx'});console.log(`Diagnostic manifest: ${manifest}`);}
  return report;
}
if(process.argv[1]&&path.resolve(process.argv[1])===fileURLToPath(import.meta.url))await buildTracePackage();
