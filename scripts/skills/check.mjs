/** Exercise the real pinned skills CLI without changing the user's installed skills. */
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { cp, lstat, mkdir, mkdtemp, readFile, readdir, realpath, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const source = fileURLToPath(new URL('../../skills/workanything', import.meta.url));
const [major, minor] = process.versions.node.split('.').map(Number);
assert(major > 22 || (major === 22 && minor >= 20), 'skills 1.7.4 requires Node >=22.20; the app runtime is unchanged');
let cli;
for (const directory of (process.env.PATH ?? '').split(path.delimiter)) {
  const candidate = path.resolve(directory, '../skills/bin/cli.mjs');
  if ((await lstat(candidate).catch(() => null))?.isFile()) { cli = candidate; break; }
}
assert(cli, 'Run task skills:check so npm exec supplies the pinned skills CLI');
const temporary = await mkdtemp(path.join(tmpdir(), 'workanything-skill-'));
try {
  const payload = path.join(temporary, 'source'), project = path.join(temporary, 'project');
  await cp(source, payload, { recursive: true });
  await mkdir(project);
  const run = args => execFileSync(process.execPath, [cli, 'add', payload, ...args], { cwd: project, env: { ...process.env, DISABLE_TELEMETRY: '1' }, encoding: 'utf8', timeout: 60000 });
  run(['--list']);
  run(['--skill', 'workanything', '--agent', 'codex', '--copy', '--yes']);
  const installed = await realpath(path.join(project, '.agents/skills/workanything'));
  const files = [];
  const visit = async (directory, relative = '') => {
    for (const entry of await readdir(directory, { withFileTypes: true })) {
      const file = path.join(directory, entry.name), name = path.join(relative, entry.name);
      assert(!entry.isSymbolicLink(), 'Copy installation must not depend on the source checkout');
      if (entry.isDirectory()) await visit(file, name);
      else files.push(name);
    }
  };
  await visit(installed);
  assert(files.includes('SKILL.md'));
  assert(files.includes('references/wa-gpt-intelligence-ui/SKILL.md'), 'Interactive HTML guidance must ship inside the representative package');
  for (const file of files) {
    const contents = await readFile(path.join(installed, file));
    assert.deepEqual(contents, await readFile(path.join(source, file)), `Incomplete installed resource: ${file}`);
    if (!file.endsWith('.md')) continue;
    const markdown = contents.toString('utf8').replace(/^```[^\n]*\n[\s\S]*?^```/gm, '');
    for (const link of markdown.matchAll(/\[[^\]]*\]\(([^\s)]+)\)/g)) {
      const target = link[1].split('#')[0];
      if (!target || /^[a-z][a-z\d+.-]*:/i.test(target)) continue;
      const resolved = await realpath(path.resolve(path.dirname(path.join(installed, file)), target));
      assert(resolved.startsWith(installed + path.sep), `Resource escapes installed skill: ${file} -> ${target}`);
    }
  }
  const expected = [];
  for (const entry of await readdir(path.join(source, 'references'), { withFileTypes: true })) {
    if (entry.isFile()) expected.push(path.join('references', entry.name));
  }
  assert(expected.every(file => files.includes(file)), 'Bundled references were omitted');
  console.log(`PASS: skills 1.7.4 discovery, isolated Codex copy installation, ${files.length} files and package-local references`);
} finally { await rm(temporary, { recursive: true, force: true }); }
