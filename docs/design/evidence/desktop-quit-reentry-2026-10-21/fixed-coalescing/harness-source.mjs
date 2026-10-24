#!/usr/bin/env node
/** Actual private app/server shutdown ordering under a stopped owned child. */
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { _electron } from 'playwright';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const execute = promisify(execFile), pause = ms => new Promise(resolve => setTimeout(resolve, ms));
const manifestPath = process.env.WA_DESKTOP_MANIFEST;
assert(manifestPath, 'Specify the exact completed package manifest');
const manifestBytes = await readFile(manifestPath), build = JSON.parse(manifestBytes);
if (build.diagnosticOnly) assert.equal(build.status, 'passed');
else assert(build.builtAt && build.sources?.['apps/desktop/main.cjs'], 'A completed normal package is required');
assert.equal(process.platform, 'darwin');
const count = Number(process.env.WA_QUIT_REQUEST_COUNT ?? 2);
assert([1, 2].includes(count));
const privateDir = await mkdtemp(path.join(tmpdir(), 'wa-gpu-quit-'));
const profile = path.join(privateDir, 'profile');
const run = path.join(root, '.analysis/product-runs', `${new Date().toISOString().replace(/[:.]/g, '-')}-desktop-quit-reentry-${randomUUID().slice(0, 8)}`);
await mkdir(run, { recursive: true, mode: 0o700 });
const report = { schemaVersion: 1, status: 'running', startedAt: new Date().toISOString(), requestCount: count,
  packageManifest: path.resolve(manifestPath), packageManifestSha256: createHash('sha256').update(manifestBytes).digest('hex'),
  diagnosticOnly: !!build.diagnosticOnly, productMainSha256: build.sources?.['apps/desktop/main.cjs'],
  scope: 'Exact private Electron app and its actual owned Rust server. Stop only the verified child, then invoke app.quit in one real main-process callback. No mock server or replaced product method.',
  limits: ['Fault injection with Node inspector attached; not the separate no-inspector single-request native shutdown tail.', 'Cleanup signals are separate from the observed normal-exit/server-lifetime invariant.'], events: [] };
let app, child, serverPid, serverBinary, output = '', exitResult;
const env = { ...process.env };
for (const key of Object.keys(env)) if (key.startsWith('WA_') || ['ELECTRON_RUN_AS_NODE', 'NODE_OPTIONS'].includes(key)) delete env[key];
Object.assign(env, { WA_DESKTOP_TEST_MODE: '1', WA_DESKTOP_TEST_PROFILE: profile, ...(build.diagnosticOnly ? { WA_DESKTOP_QUIT_TRACE: '1' } : {}) });
async function bounded(promise, milliseconds, label) {
  let timer;
  try { return await Promise.race([promise, new Promise((_, reject) => { timer = setTimeout(() => reject(Error(`${label}: ${milliseconds}ms deadline`)), milliseconds); })]); }
  finally { clearTimeout(timer); }
}
async function processState(pid) {
  try {
    const { stdout } = await execute('/bin/ps', ['-p', String(pid), '-o', 'pid=,ppid=,stat=,command='], { timeout: 1000 });
    const match = /^\s*(\d+)\s+(\d+)\s+(\S+)\s+(.*)$/s.exec(stdout.trim());
    return match ? { pid: Number(match[1]), parent: Number(match[2]), state: match[3], command: match[4] } : null;
  } catch (error) { if (error.code === 1) return null; throw error; }
}
const isOwnedServer = state => !!state && state.command.includes(serverBinary) && state.command.includes(profile);
try {
  app = await _electron.launch({ executablePath: build.executable, args: [], env, timeout: 30000 });
  child = app.process();
  const exited = once(child, 'exit');
  child.on('exit', (code, signal) => { exitResult = { code, signal, at: new Date().toISOString() }; report.events.push({ event: 'app-exit', ...exitResult }); });
  for (const pipe of [child.stdout, child.stderr]) pipe.on('data', bytes => { output = (output + bytes.toString()).slice(-150000); });
  const identity = await app.evaluate(({ app }) => ({ pid: process.pid, userData: app.getPath('userData'), resources: process.resourcesPath }));
  assert.equal(identity.pid, child.pid); assert.equal(identity.userData, profile);
  serverBinary = path.join(identity.resources, 'bin/wa-server');
  const page = await app.firstWindow();
  await page.waitForURL(url => url.hostname === '127.0.0.1' && url.protocol === 'http:', { timeout: 20000 });
  const owner = JSON.parse(await readFile(path.join(profile, 'server/owner.json'), 'utf8'));
  serverPid = owner.pid;
  assert.equal(owner.mode, 'parent-managed');
  const before = await processState(serverPid);
  assert(isOwnedServer(before), 'Refuse to signal any other server');
  assert.equal(before.parent, child.pid);
  report.identity = { appPid: child.pid, serverPid, ownerMode: owner.mode, privateProfileVerified: true };
  report.before = { ...before, command: '[verified exact diagnostic binary and private profile]' };
  process.kill(serverPid, 'SIGSTOP');
  const until = Date.now() + 1500;
  let stopped;
  do { stopped = await processState(serverPid); if (stopped?.state.includes('T')) break; await pause(25); } while (Date.now() < until);
  assert(isOwnedServer(stopped) && stopped.state.includes('T'), 'Owned server did not enter stopped state');
  report.events.push({ event: 'owned-server-stopped', at: new Date().toISOString(), state: stopped.state });
  const start = performance.now();
  const request = app.evaluate(({ app }, requestCount) => { for (let i = 0; i < requestCount; i++) app.quit(); }, count);
  request.catch(() => {}); // Actual exit/events, not a dying inspector response, determine the result.
  const [code, signal] = await bounded(exited, 12000, 'Actual app exit');
  report.appExit = { code, signal, milliseconds: performance.now() - start };
  const remaining = await processState(serverPid);
  report.serverAtAppExit = remaining ? { ...remaining, command: '[verified private child]' } : null;
  report.parentExitedBeforeServer = !!remaining && !remaining.state.startsWith('Z');
  report.trace = output.split('\n').filter(line => line.startsWith('[WA_QUIT_TRACE]')).map(line => JSON.parse(line.slice('[WA_QUIT_TRACE]'.length)));
  if (build.diagnosticOnly) assert(report.trace.some(event => event.event === 'before-quit'), 'Actual main lifecycle trace missing');
  assert.equal(code, 0); assert.equal(signal, null);
  assert.equal(report.parentExitedBeforeServer, false, 'Normal app exit left its stopped storage owner alive');
  report.status = 'passed';
} catch (error) {
  report.status = 'failed'; report.error = error.stack; process.exitCode = 1;
} finally {
  report.exitObservedBeforeCleanup = exitResult ?? null;
  if (child && child.exitCode === null && child.signalCode === null) {
    report.events.push({ event: 'failure-cleanup-app-kill', at: new Date().toISOString() });
    child.kill('SIGKILL');
    await bounded(once(child, 'close'), 3000, 'App cleanup').catch(() => {});
  }
  if (!serverPid) {
    const owner = await readFile(path.join(profile, 'server/owner.json'), 'utf8').then(JSON.parse).catch(() => null);
    if (owner?.mode === 'parent-managed' && Number.isInteger(owner.pid)) {
      serverPid = owner.pid;
      serverBinary ??= path.join(build.appPath, 'Contents/Resources/bin/wa-server');
    }
  }
  if (serverPid) {
    let state = await processState(serverPid);
    if (isOwnedServer(state) && !state.state.startsWith('Z')) {
      report.events.push({ event: 'cleanup-owned-server-continue', at: new Date().toISOString() });
      process.kill(serverPid, 'SIGCONT');
      for (let i = 0; i < 30; i++) { await pause(50); state = await processState(serverPid); if (!state || state.state.startsWith('Z')) break; }
      if (isOwnedServer(state) && !state.state.startsWith('Z')) {
        report.events.push({ event: 'cleanup-owned-server-kill', at: new Date().toISOString() }); process.kill(serverPid, 'SIGKILL');
      }
    }
    report.serverAfterCleanup = await processState(serverPid).then(value => value ? { pid: value.pid, state: value.state } : null);
  }
  await writeFile(path.join(run, 'native-output.log'), output, { mode: 0o600 });
  if (!report.serverAfterCleanup || report.serverAfterCleanup.state.startsWith('Z')) {
    await rm(privateDir, { recursive: true, force: true }); report.privateFixtureRemoved = true;
  }
  report.finishedAt = new Date().toISOString();
  report.sourceSha256 = createHash('sha256').update(await readFile(fileURLToPath(import.meta.url))).digest('hex');
  await writeFile(path.join(run, 'desktop-quit-reentry.json'), JSON.stringify(report, null, 2) + '\n', { mode: 0o600 });
  console.log(`Evidence: ${path.relative(root, run)}/desktop-quit-reentry.json`);
}
