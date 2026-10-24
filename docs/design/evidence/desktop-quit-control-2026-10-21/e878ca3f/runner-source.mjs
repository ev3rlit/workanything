#!/usr/bin/env node
/** Same Electron native framework, own minimal window, no WorkAnything runtime. */
import assert from 'node:assert/strict';
import { spawn, execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { once } from 'node:events';
import { createHash, randomUUID } from 'node:crypto';
import { copyFile, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { packager } from '@electron/packager';
import { ownedProcessState } from './owned-process-state.mjs';

assert.equal(process.platform, 'darwin');
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const execute = promisify(execFile), hash = value => createHash('sha256').update(value).digest('hex');
const manifestPath = process.env.WA_DESKTOP_MANIFEST;
assert(manifestPath, 'Select the completed normal product manifest for an exact native-framework comparison');
const product = JSON.parse(await readFile(manifestPath, 'utf8'));
assert.equal(product.platform, process.platform); assert.equal(product.arch, process.arch); assert.equal(product.diagnosticOnly, undefined);
assert.equal(product.runtimePolicy.declarativePerformanceObserver, 'disabled-on-macos');
const run = path.join(root, '.analysis/product-runs', `${new Date().toISOString().replace(/[:.]/g, '-')}-desktop-quit-control-${randomUUID().slice(0, 8)}`);
const temporary = await mkdtemp(path.join(tmpdir(), 'wa-quit-control-'));
await mkdir(run, { recursive: true, mode: 0o700 });
const source = path.join(temporary, 'source'), out = path.join(temporary, 'package'), profile = path.join(temporary, 'profile'), helper = path.join(temporary, 'normal-quit');
await mkdir(source);
const main = `const {app,BrowserWindow}=require('electron');
const fs=require('node:fs');
app.setPath('userData',process.env.WA_CONTROL_PROFILE);
app.commandLine.appendSwitch('disable-features','DeclarativePerformanceObserver');
const record=(event,extra={})=>fs.writeSync(1,JSON.stringify({event,time:Date.now(),monotonicNs:process.hrtime.bigint().toString(),...extra})+'\\n');
for(const event of ['before-quit','will-quit','quit'])app.on(event,(_event,code)=>record(event,{code}));
app.on('child-process-gone',(_event,value)=>record('child-process-gone',{type:value.type,reason:value.reason,exitCode:value.exitCode}));
process.once('exit',code=>record('node-exit',{code}));
app.on('window-all-closed',()=>app.quit());
app.whenReady().then(async()=>{
const window=new BrowserWindow({width:800,height:600,show:true,webPreferences:{nodeIntegration:false,contextIsolation:true,sandbox:true}});
window.webContents.session.setPermissionRequestHandler((_contents,_permission,callback)=>callback(false));
window.on('closed',()=>record('window-closed'));
await window.loadURL('data:text/html,'+encodeURIComponent('<title>WorkAnything own Electron quit control</title><style>body{font:24px system-ui;background:#f6f5f2;color:#282827;margin:48px}</style><p>Own Electron window</p><p>Native shutdown comparison</p>'));
await window.webContents.executeJavaScript('new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)))');
record('ready',{pid:process.pid,versions:process.versions,dpoDisabled:app.commandLine.getSwitchValue('disable-features').includes('DeclarativePerformanceObserver')});
});
`;
await writeFile(path.join(source, 'main.cjs'), main);
await writeFile(path.join(source, 'package.json'), JSON.stringify({ name: 'workanything-quit-control', version: '0.1.0', main: 'main.cjs', private: true }));
await writeFile(path.join(run, 'control-main.cjs'), main);
const report = { schemaVersion: 1, status: 'running', startedAt: new Date().toISOString(), comparisonManifest: path.relative(root, manifestPath), comparisonManifestSha256: hash(await readFile(manifestPath)), sourceHashes: {}, rounds: [], limits: ['Diagnostic minimal Electron window only, not product validation. No Rust server, document, collaboration or product JS runs.', 'Normal exact-PID AppKit termination retains the original12s criterion; after a sealed failure only, one1-second sample may use15s for tool completion.', 'Own disposable profile/package only. No Node inspector, renderer CDP, app.exit, GPU or sandbox disabling, system permission changes or unrelated process sampling.'] };
for (const file of ['scripts/tests/desktop-quit-control.mjs', 'scripts/tests/owned-process-state.mjs', 'scripts/tests/terminate-owned.swift']) report.sourceHashes[file] = hash(await readFile(path.join(root, file)));
const env = { ...process.env }; for (const key of Object.keys(env)) if (key.startsWith('WA_') || ['ELECTRON_RUN_AS_NODE', 'NODE_OPTIONS'].includes(key)) delete env[key];
env.WA_CONTROL_PROFILE = profile;
let child, controlBundle, stdout = '', stderr = '';
const alive = pid => { try { process.kill(pid, 0); return true; } catch (error) { if (error.code === 'ESRCH') return false; throw error; } };
async function bounded(promise, milliseconds, label) { let timer; try { return await Promise.race([promise, new Promise((_, reject) => { timer = setTimeout(() => reject(Error(label + ' exceeded ' + milliseconds + 'ms')), milliseconds); })]); } finally { clearTimeout(timer); } }
async function compareNativeFramework(control, original) {
  const files = [control, original], comparison = [];
  const packagerSource = await readFile(path.join(root, 'node_modules/@electron/packager/dist/mac.js'), 'utf8');
  const sentinel = packagerSource.match(/INTEGRITY_DIGEST_SENTINEL = '([A-Za-z0-9]+)'/)?.[1];
  assert(sentinel && packagerSource.includes('const PAYLOAD_LEN = 34;'), 'Verify the installed official integrity-slot contract');
  for (const [index, file] of files.entries()) {
    const before = hash(await readFile(file)), copy = path.join(temporary, `framework-comparison-${index}.data`);
    const uuid = (await execute('/usr/bin/dwarfdump', ['--uuid', file], { timeout: 10000 })).stdout.match(/UUID: ([A-Fa-f0-9-]+)/)?.[1];
    assert(uuid, 'Native UUID must be readable');
    // These detached data copies are never executed or put back into either app.
    // Both actual apps retain their verified signatures and enforced ASAR integrity.
    await copyFile(file, copy);
    await execute('/usr/bin/codesign', ['--remove-signature', copy], { timeout: 10000 });
    const bytes = await readFile(copy), marker = Buffer.from(sentinel), positions = [];
    for (let offset = bytes.indexOf(marker); offset >= 0; offset = bytes.indexOf(marker, offset + marker.length)) positions.push(offset + marker.length);
    assert.equal(positions.length, 1, 'This arm64 framework has one integrity digest slot');
    const offset = positions[0]; assert.equal(bytes[offset], 1); assert.equal(bytes[offset + 1], 1);
    bytes.fill(0, offset, offset + 34); // Comparison buffer only, not an executable write.
    comparison.push({ originalSha256: before, uuid, normalizedBytes: bytes.length, normalizedSha256: hash(bytes), integritySlotOffset: offset });
    assert.equal(hash(await readFile(file)), before, 'Original signed framework was not modified');
  }
  assert.equal(comparison[0].uuid, comparison[1].uuid);
  assert.equal(comparison[0].normalizedSha256, comparison[1].normalizedSha256, 'All native bytes match except official ASAR digest and code signature');
  return { method: 'Official codesign removes signatures from detached nonexecuted data copies; only the documented34-byte ASAR digest slot is normalized in memory. Actual signed app binaries remain unchanged.', packagerMacSourceSha256: hash(packagerSource), control: comparison[0], product: comparison[1] };
}
try {
  report.os = (await execute('/usr/bin/sw_vers', [], { timeout: 1000 })).stdout.trim();
  const packages = await packager({ dir: source, name: 'WorkAnything', appBundleId: 'dev.workanything.quit-control', appVersion: '0.1.0', platform: process.platform, arch: process.arch, electronVersion: product.electron, out, overwrite: false, prune: false, asar: true, download: { cacheRoot: path.join(root, '.cache/electron') } });
  const bundle = path.join(packages[0], 'WorkAnything.app'), executable = path.join(bundle, 'Contents/MacOS/WorkAnything');
  controlBundle = bundle;
  await execute('/usr/bin/codesign', ['--force', '--deep', '--sign', '-', bundle], { timeout: 30000 });
  await execute('/usr/bin/codesign', ['--verify', '--deep', '--strict', bundle], { timeout: 30000 });
  const relativeFramework = 'Contents/Frameworks/Electron Framework.framework/Versions/A/Electron Framework';
  report.frameworkSha256 = hash(await readFile(path.join(bundle, relativeFramework)));
  report.productFrameworkSha256 = hash(await readFile(path.join(product.appPath, relativeFramework)));
  report.nativeCodeComparison = await compareNativeFramework(path.join(bundle, relativeFramework), path.join(product.appPath, relativeFramework));
  report.controlMainSha256 = hash(main);
  await execute('/usr/bin/swiftc', [path.join(root, 'scripts/tests/terminate-owned.swift'), '-o', helper], { timeout: 30000, maxBuffer: 65536 });
  for (let index = 1; index <= 3; index++) {
    const round = { index, status: 'running', events: [] }; report.rounds.push(round); stdout = ''; stderr = '';
    child = spawn(executable, [], { env, cwd: temporary, detached: true, stdio: ['ignore', 'pipe', 'pipe'] });
    const closed = once(child, 'close'), spawned = once(child, 'spawn');
    let pending = '', readyResolve; const ready = new Promise(resolve => { readyResolve = resolve; });
    child.stdout.on('data', bytes => { stdout = (stdout + bytes).slice(-65536); pending += bytes; let end; while ((end = pending.indexOf('\n')) >= 0) { const line = pending.slice(0, end); pending = pending.slice(end + 1); try { const value = JSON.parse(line); if (round.events.length < 128) round.events.push(value); if (value.event === 'ready') readyResolve(value); } catch {} } });
    child.stderr.on('data', bytes => { stderr = (stderr + bytes).slice(-32768); });
    await spawned; const state = await bounded(ready, 15000, 'control window ready'); assert(state.dpoDisabled);
    await new Promise(resolve => setTimeout(resolve, 1500));
    round.beforeQuit = await ownedProcessState(child.pid);
    const started = performance.now(); round.quitRequestedAt = new Date().toISOString();
    const response = await execute(helper, [String(child.pid), executable], { timeout: 4000, maxBuffer: 8192 });
    assert.equal(response.stdout.trim(), 'normal-termination-requested');
    try { const [code, signal] = await bounded(closed, Math.max(0, 12000 - (performance.now() - started)), 'normal control exit since AppKit request'); round.exitMs = performance.now() - started; assert(round.exitMs <= 12000); assert.equal(code, 0); assert.equal(signal, null); assert(!alive(child.pid));
      const observedHelpers = round.beforeQuit.processes.filter(value => value.pid !== child.pid).map(value => value.pid);
      const cleanupDeadline = performance.now() + 3000;
      let remaining = [];
      do {
        remaining = [];
        for (const pid of observedHelpers) {
          const value = await execute('/bin/ps', ['-p', String(pid), '-o', 'args='], { timeout: 500, maxBuffer: 16384 }).catch(error => { if (error.code === 1) return { stdout: '' }; throw error; });
          if (value.stdout.includes(bundle)) remaining.push(pid);
        }
        if (!remaining.length) break;
        await new Promise(resolve => setTimeout(resolve, 100));
      } while (performance.now() < cleanupDeadline);
      round.observedHelpers = { pids: observedHelpers, remaining, scope: 'Exact PIDs observed before quit; a reused PID outside this private bundle is not counted or signalled.' };
      assert.equal(remaining.length, 0, 'Observed own helper identities must end before private profile removal');
      round.status = 'passed'; child = undefined; }
    catch (error) {
      round.status = 'failed'; round.error = error.message; round.deadline = { at: new Date().toISOString(), appAlive: alive(child.pid), exitCode: child.exitCode, signal: child.signalCode };
      await writeFile(path.join(run, 'quit-deadline.json'), JSON.stringify(round, null, 2) + '\n', { flag: 'wx' });
      round.afterFailure = await ownedProcessState(child.pid);
      if (alive(child.pid)) {
        const file = path.join(run, 'owned-control-sample.txt'), sample = { onlyAfterRecordedFailure: true, pid: child.pid, collectionSeconds: 1, toolDeadlineMs: 15000 }; round.sample = sample;
        try { await execute('/usr/bin/sample', [String(child.pid), '1', '1', '-file', file], { timeout: 15000, maxBuffer: 65536 }); const bytes = await readFile(file); Object.assign(sample, { status: 'collected', file: path.basename(file), bytes: bytes.length, sha256: hash(bytes) }); } catch (cause) { Object.assign(sample, { status: 'unavailable', error: cause.message.replaceAll(temporary, '[private-fixture]') }); }
      }
      throw error;
    }
  }
  report.status = 'passed';
} catch (error) { report.status = 'failed'; report.error = error.message.replaceAll(temporary, '[private-fixture]'); report.stderr = stderr.replaceAll(temporary, '[private-fixture]'); process.exitCode = 1; }
finally {
  if (child && child.exitCode === null && child.signalCode === null) { report.forcedFailureCleanup = { pid: child.pid, countsAsNormalExit: false }; const closed = once(child, 'close'); try { process.kill(-child.pid, 'SIGKILL'); } catch { child.kill('SIGKILL'); } await bounded(closed, 3000, 'owned cleanup').catch(() => {}); }
  for (const pid of new Set(report.rounds.flatMap(round => round.beforeQuit?.processes.map(value => value.pid) ?? []))) {
    const value = await execute('/bin/ps', ['-p', String(pid), '-o', 'args='], { timeout: 500, maxBuffer: 16384 }).catch(() => ({ stdout: '' }));
    if (controlBundle && value.stdout.includes(controlBundle)) {
      (report.forcedFailureHelperCleanup ??= []).push({ pid, identityVerifiedInPrivateBundle: true, countsAsNormalExit: false });
      report.status = 'failed'; process.exitCode = 1;
      try { process.kill(pid, 'SIGKILL'); } catch (error) { if (error.code !== 'ESRCH') throw error; }
    }
  }
  await rm(temporary, { recursive: true, force: true }); report.privateFixtureRemoved = true; report.finishedAt = new Date().toISOString();
  report.changedSources = []; for (const [file, sha] of Object.entries(report.sourceHashes)) if (hash(await readFile(path.join(root, file))) !== sha) report.changedSources.push(file);
  await writeFile(path.join(run, 'desktop-quit-control.json'), JSON.stringify(report, null, 2) + '\n', { flag: 'wx' }); console.log('Evidence: ' + path.relative(root, path.join(run, 'desktop-quit-control.json')));
}
