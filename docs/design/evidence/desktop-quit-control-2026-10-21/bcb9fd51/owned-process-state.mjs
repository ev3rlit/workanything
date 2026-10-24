/** Read metadata only for a runner-owned PID and its bounded descendant tree. */
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { availableParallelism, freemem, loadavg, totalmem } from 'node:os';
const execute = promisify(execFile);

export async function ownedProcessState(pid) {
  if (!Number.isSafeInteger(pid) || pid <= 1) throw Error('An exact owned PID is required');
  const started = performance.now();
  const result = { at: new Date().toISOString(), rootPid: pid, loadAverage: loadavg(), availableParallelism: availableParallelism(), freeMemoryBytes: freemem(), totalMemoryBytes: totalmem(), processes: [], errors: [] };
  const pending = [{ pid, depth: 0 }], seen = new Set();
  while (pending.length && seen.size < 64) {
    const next = pending.shift();
    if (seen.has(next.pid)) continue;
    seen.add(next.pid);
    try {
      const { stdout } = await execute('/bin/ps', ['-p', String(next.pid), '-o', 'pid=,ppid=,stat=,%cpu=,rss=,etime=,args='], { timeout: 1000, maxBuffer: 32768 });
      const match = stdout.trim().match(/^(\d+)\s+(\d+)\s+(\S+)\s+([\d.]+)\s+(\d+)\s+(\S+)\s+([\s\S]+)$/);
      if (match) result.processes.push({ pid: Number(match[1]), parentPid: Number(match[2]), state: match[3], cpuPercent: Number(match[4]), rssKiB: Number(match[5]), elapsed: match[6], type: match[7].match(/--type=([\w-]+)/)?.[1] ?? (next.depth === 0 ? 'owned-main' : 'owned-child'), utility: match[7].match(/--utility-sub-type=([\w.]+)/)?.[1] ?? null });
      // Do not retain argv, filenames, URLs or the metadata of unrelated processes.
      if (next.depth < 3) {
        const { stdout: children } = await execute('/usr/bin/pgrep', ['-P', String(next.pid)], { timeout: 1000, maxBuffer: 8192 }).catch(error => { if (error.code === 1) return { stdout: '' }; throw error; });
        for (const child of children.trim().split(/\s+/).map(Number)) if (Number.isSafeInteger(child) && child > 1) pending.push({ pid: child, depth: next.depth + 1 });
      }
    } catch (error) { result.errors.push({ pid: next.pid, code: String(error.code ?? error.name), killed: error.killed === true }); }
  }
  result.durationMs = performance.now() - started;
  result.truncated = pending.length > 0;
  return result;
}
