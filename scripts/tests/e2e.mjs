#!/usr/bin/env node
/** Actual HTTP/WebSocket/CLI collaboration, durability and offline-backup verification. */
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { createHash, randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { access, mkdir, mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises'
import { createServer } from 'node:net'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import * as Y from 'yjs'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')
const executable = name => path.join(ROOT, 'target/debug', name + (process.platform === 'win32' ? '.exe' : ''))
const started = Date.now()
const stamp = new Date().toISOString().replace(/[:.]/g, '-')
const evidenceDir = path.join(ROOT, '.analysis/product-runs', `${stamp}-${randomUUID().slice(0, 8)}`)
await mkdir(evidenceDir, { recursive: true })
const temporary = await mkdtemp(path.join(tmpdir(), 'workanything-e2e-'))
const dataDir = path.join(temporary, 'server')
const restoredDir = path.join(temporary, 'restored')
const report = {
  schemaVersion: 1,
  startedAt: new Date(started).toISOString(),
  status: 'running',
  environment: { platform: process.platform, arch: process.arch, node: process.version, transport: 'loopback HTTP/WebSocket' },
  cases: [],
  limits: [
    '두 독립 Yjs client와 Rust CLI의 실제 서버 통합 검증이며 두 물리 장치 검증은 아니다.',
    '브라우저 DOM·IndexedDB·한글 IME·CodeMirror UI 검증은 별도다.',
    'Linux/Docker 설치·TLS·독립 운영자·장시간 네트워크·모델 제공자 호환성은 이 실행에서 검증하지 않는다.',
  ],
}
let server
let base
const clients = []

function cleanEnvironment() {
  const env = { ...process.env }
  for (const key of ['WA_TOKEN', 'WA_PASSWORD', 'WA_CONFIG_HOME', 'WA_BIND', 'WA_DATA_DIR', 'WA_WEB_DIR', 'WA_TASK_ARGS']) delete env[key]
  return { ...env, CARGO_HOME: path.join(ROOT, '.cache/cargo'), RUST_LOG: 'error' }
}
const delay = ms => new Promise(resolve => setTimeout(resolve, ms))
async function eventually(label, predicate, timeout = 10000) {
  const deadline = Date.now() + timeout
  while (Date.now() < deadline) {
    if (await predicate()) return
    await delay(20)
  }
  throw new Error(`시간 초과: ${label}`)
}
function canonical(value) {
  if (Array.isArray(value)) return value.map(canonical)
  if (value && typeof value === 'object') return Object.fromEntries(Object.keys(value).sort().map(key => [key, canonical(value[key])]))
  return value
}
const encoded = bytes => Buffer.from(bytes).toString('base64')
const decoded = text => new Uint8Array(Buffer.from(text, 'base64'))
const current = client => JSON.stringify(canonical(client.doc.getMap('objects').toJSON()))
async function caseOf(name, callback) {
  const before = Date.now()
  try {
    const details = await callback()
    report.cases.push({ name, status: 'passed', durationMs: Date.now() - before, ...(details ? { details } : {}) })
    console.log(`PASS ${name}`)
  } catch (error) {
    report.cases.push({ name, status: 'failed', durationMs: Date.now() - before, error: error.message })
    throw error
  }
}
async function processResult(binary, args, { input, env = {} } = {}) {
  const child = spawn(binary, args, { cwd: ROOT, env: { ...cleanEnvironment(), ...env }, stdio: ['pipe', 'pipe', 'pipe'] })
  let stdout = '', stderr = ''
  child.stdout.on('data', bytes => { stdout += bytes.toString() })
  child.stderr.on('data', bytes => { stderr += bytes.toString() })
  child.stdin.end(input ?? '')
  const [code] = await once(child, 'close')
  return { code, stdout, stderr }
}
async function availablePort() {
  const listener = createServer()
  listener.listen(0, '127.0.0.1')
  await once(listener, 'listening')
  const port = listener.address().port
  await new Promise((resolve, reject) => listener.close(error => error ? reject(error) : resolve()))
  return port
}
async function startServer(directory, port) {
  base = `http://127.0.0.1:${port}`
  const child = spawn(executable('wa-server'), ['--bind', `127.0.0.1:${port}`, '--data-dir', directory,
    '--web-dir', path.join(ROOT, 'apps/web/dist')], { cwd: ROOT, env: cleanEnvironment(), stdio: ['ignore', 'pipe', 'pipe'] })
  let diagnostics = ''
  child.stdout.on('data', () => {})
  child.stderr.on('data', bytes => { diagnostics = (diagnostics + bytes.toString()).slice(-2000) })
  server = child
  await eventually('서버 readiness', async () => {
    if (child.exitCode !== null) throw new Error(`서버 시작 실패(exit ${child.exitCode}): ${diagnostics}`)
    try { return (await fetch(`${base}/api/ready`, { signal: AbortSignal.timeout(500) })).ok } catch { return false }
  }, 15000)
}
async function stopServer(signal = 'SIGINT') {
  if (!server || server.exitCode !== null) return
  const child = server
  const closed = once(child, 'close')
  child.kill(signal)
  await Promise.race([closed, delay(5000).then(() => { if (child.exitCode === null) child.kill('SIGKILL') })])
  if (child.exitCode === null) await closed
  server = undefined
}
async function request(method, endpoint, token, body, expected = 200) {
  const headers = token ? { Authorization: `Bearer ${token}` } : {}
  let payload = body
  if (body !== undefined && !(body instanceof FormData)) {
    headers['Content-Type'] = 'application/json'
    payload = JSON.stringify(body)
  }
  const response = await fetch(`${base}/api${endpoint}`, { method, headers, body: payload, signal: AbortSignal.timeout(10000) })
  let value
  try { value = await response.json() } catch { value = null }
  assert.equal(response.status, expected, `${method} ${endpoint}: HTTP ${response.status}, code=${value?.code ?? 'non-JSON'}`)
  return value
}
const command = (operations, expectedRevision, idempotencyKey = randomUUID()) => ({ protocolVersion: 1, schemaVersion: 1,
  idempotencyKey, ...(expectedRevision ? { expectedRevision } : {}), operations })
const object = (id, kind = 'sticky', extra = {}) => ({ id, kind, title: id, x: 40, y: 50, width: 260, height: 180,
  z: 0, color: '#fff4b8', text: '기준🙂', data: {}, contentVersion: 1, ...extra })
const document = (id, token) => request('GET', `/canvases/${id}`, token)

class Client {
  constructor(canvas, token) {
    this.canvas = canvas
    this.token = token
    this.doc = new Y.Doc()
    this.objects = this.doc.getMap('objects')
    this.origin = Symbol('local-user')
    this.remote = Symbol('remote-server')
    this.undo = new Y.UndoManager(this.objects, { trackedOrigins: new Set([this.origin]), captureTimeout: 0 })
    this.pending = new Set()
    this.events = []
    this.errors = []
    this.ready = false
    this.doc.on('update', (update, origin) => {
      if (origin !== this.remote && this.ready) this.sendUpdate(update)
    })
    clients.push(this)
  }
  text(id) { return this.objects.get(id).get('text') }
  edit(action) { this.doc.transact(action, this.origin) }
  send(value) { assert.equal(this.socket?.readyState, WebSocket.OPEN); this.socket.send(JSON.stringify(value)) }
  sendUpdate(update) {
    const id = randomUUID()
    this.pending.add(id)
    this.send({ type: 'update', update: encoded(update), idempotencyKey: id })
    return id
  }
  async connect() {
    assert(!this.ready, '이미 연결한 client')
    this.socket = new WebSocket(`${base.replace('http:', 'ws:')}/api/canvases/${this.canvas}/ws`)
    this.socket.addEventListener('open', () => this.send({ type: 'auth', token: this.token }))
    this.socket.addEventListener('close', () => { this.ready = false })
    this.socket.addEventListener('error', () => this.errors.push('SOCKET_ERROR'))
    this.socket.addEventListener('message', ({ data }) => {
      const message = JSON.parse(String(data))
      this.events.push(message)
      if (message.type === 'sync') {
        const remoteDoc = new Y.Doc()
        remoteDoc.getMap('objects')
        Y.applyUpdate(remoteDoc, decoded(message.state))
        const missing = Y.encodeStateAsUpdate(this.doc, Y.encodeStateVector(remoteDoc))
        Y.applyUpdate(this.doc, decoded(message.state), this.remote)
        remoteDoc.destroy()
        this.role = message.role
        this.pending.clear()
        this.ready = true
        if (missing.length > 2) this.sendUpdate(missing)
      } else if (message.type === 'update') {
        Y.applyUpdate(this.doc, decoded(message.update), this.remote)
      } else if (message.type === 'ack') this.pending.delete(message.requestId)
      else if (message.type === 'role') this.role = message.role
      else if (message.type === 'error') this.errors.push(message.code)
    })
    await eventually('WebSocket auth·sync', () => this.ready || (this.errors.length && (() => { throw new Error(`socket: ${this.errors.at(-1)}`) })()))
    await this.flush()
  }
  async flush() { await eventually('서버 durable ACK', () => this.pending.size === 0) }
  async disconnect() {
    if (!this.socket || this.socket.readyState === WebSocket.CLOSED) { this.ready = false; return }
    this.ready = false
    const closed = once(this.socket, 'close')
    this.socket.close()
    await Promise.race([closed, delay(3000).then(() => { throw new Error('WebSocket 종료 시간 초과') })])
  }
  destroy() { this.undo.destroy(); this.doc.destroy() }
}
async function converge(a, b) {
  await a.flush(); await b.flush()
  await eventually('두 사용자 CRDT 수렴', () => current(a) === current(b))
}
async function cli(args, token, input) {
  const result = await processResult(executable('wa'), ['--server', base, '--config', path.join(temporary, 'cli/config.json'), ...args],
    { input, env: token ? { WA_TOKEN: token } : {} })
  assert.equal(result.code, 0, `CLI ${args[0]} 종료코드 ${result.code}`)
  let value
  try { value = JSON.parse(result.stdout) } catch { throw new Error('CLI stdout은 단일 JSON이어야 합니다') }
  assert.equal(value.ok, true, `CLI error code=${value.error?.code}`)
  assert.equal(value.protocolVersion, 1)
  return value.result
}

try {
  await access(executable('wa-server'))
  await access(executable('wa'))
  const port = await availablePort()
  await startServer(dataDir, port)
  let alice, bob, outsider, project, canvas, secondCanvas, a, b, assetId
  const password = `test-${randomUUID()}-password`
  await caseOf('자체 계정·프로젝트·다중 캔버스·ACL', async () => {
    alice = await request('POST', '/register', null, { name: 'Alice', email: 'alice@example.test', password })
    bob = await request('POST', '/register', null, { name: 'Bob', email: 'bob@example.test', password })
    outsider = await request('POST', '/register', null, { name: 'Outsider', email: 'outside@example.test', password })
    await request('POST', '/login', null, { email: 'alice@example.test', password: 'wrong-password' }, 401)
    project = (await request('POST', '/projects', alice.token, { title: '실제 협업' })).project.id
    await request('PATCH', `/projects/${project}`, alice.token, { title: '협업 검증 프로젝트' })
    await request('POST', `/projects/${project}/members`, alice.token, { email: 'bob@example.test', role: 'editor' })
    canvas = (await request('POST', `/projects/${project}/canvases`, alice.token, { title: '주 캔버스' })).canvas.id
    secondCanvas = (await request('POST', `/projects/${project}/canvases`, bob.token, { title: '두 번째 캔버스' })).canvas.id
    await request('PATCH', `/canvases/${secondCanvas}`, alice.token, { title: '독립 캔버스' })
    assert.equal((await request('GET', `/projects/${project}/canvases`, bob.token)).canvases.length, 2)
    await request('GET', `/canvases/${canvas}`, outsider.token, undefined, 403)
    await request('GET', `/canvases/${canvas}`, null, undefined, 401)
    await request('POST', `/projects/${project}/members`, bob.token, { email: 'outside@example.test', role: 'admin' }, 403)
    assert.equal((await request('GET', '/projects', outsider.token)).projects.length, 0)
    const temporaryCanvas = (await request('POST', `/projects/${project}/canvases`, alice.token, { title: '삭제할 캔버스' })).canvas.id
    await request('DELETE', `/canvases/${temporaryCanvas}`, alice.token)
    await request('GET', `/canvases/${temporaryCanvas}`, alice.token, undefined, 404)
    return { independentAccounts: 3, retainedCanvases: 2, authentication: 'local Argon2 account' }
  })
  await caseOf('실제 WebSocket 두 사용자 CRUD·presence·본문 동시 입력', async () => {
    await request('POST', `/canvases/${canvas}/commands`, alice.token, command([{ type: 'create', object: object('shared') },
      { type: 'create', object: object('undo', 'code', { text: '원문' }) }]))
    a = new Client(canvas, alice.token); b = new Client(canvas, bob.token)
    await Promise.all([a.connect(), b.connect()])
    a.edit(() => a.text('shared').insert(0, 'A'))
    b.edit(() => b.text('shared').insert(0, 'B'))
    await converge(a, b)
    const concurrent = a.text('shared').toString()
    assert(concurrent.includes('A') && concurrent.includes('B') && concurrent.includes('기준🙂'))
    a.edit(() => a.objects.get('shared').set('x', 120))
    b.edit(() => b.objects.get('shared').set('y', 220))
    await converge(a, b)
    assert.equal(a.objects.get('shared').get('x'), 120)
    assert.equal(a.objects.get('shared').get('y'), 220)
    const presenceRevision = (await document(canvas, alice.token)).revision
    a.send({ type: 'presence', cursor: { x: 18, y: 29 }, selection: ['shared'] })
    await eventually('상대 커서·선택', () => b.events.some(event => event.type === 'presence' && event.userId === alice.user.id && event.cursor?.x === 18))
    assert.equal((await document(canvas, alice.token)).revision, presenceRevision)
    const snapshot = await document(canvas, bob.token)
    assert.equal(snapshot.objects.find(item => item.id === 'shared').text, concurrent)
    assert.equal((await document(secondCanvas, alice.token)).objects.length, 0)
    return { concurrentText: concurrent, independentProperties: ['x', 'y'], presencePersisted: false }
  })
  await caseOf('오프라인 양쪽 편집·재접속·중복 재전달', async () => {
    const eventCount = a.events.length
    await b.disconnect()
    await eventually('퇴장 presence', () => a.events.slice(eventCount).some(event => event.type === 'presence' && event.userId === bob.user.id && event.left))
    b.edit(() => b.text('shared').insert(b.text('shared').length, '-오프라인-B'))
    a.edit(() => a.text('shared').insert(a.text('shared').length, '-온라인-A'))
    await a.flush()
    await b.connect()
    await converge(a, b)
    assert(a.text('shared').toString().includes('-오프라인-B'))
    assert(a.text('shared').toString().includes('-온라인-A'))
    const duplicate = Y.encodeStateAsUpdate(b.doc)
    const key = randomUUID()
    const first = await request('POST', `/canvases/${canvas}/updates`, bob.token, { update: encoded(duplicate), idempotencyKey: key })
    const second = await request('POST', `/canvases/${canvas}/updates`, bob.token, { update: encoded(duplicate), idempotencyKey: key })
    assert.equal(second.replayed, true)
    assert.equal(first.revision, second.revision)
    assert.equal(first.storage.server.status,'committed');assert.equal(first.storage.server.revision,first.revision)
    assert.equal(first.storage.device.status,'not-observed');assert.equal(first.storage.peerDisplay.status,'not-observed');assert.equal(first.storage.peerDisplay.waited,false)
    assert.deepEqual(first.storage,second.storage)
    await converge(a, b)
    return { offlineEditsRetained: true, duplicateReplayCreatesNoExtraMutation: true }
  })
  await caseOf('개인별 undo·redo는 상대 변경 보존', async () => {
    a.undo.clear(); b.undo.clear()
    a.edit(() => a.text('undo').insert(0, 'Alice-'))
    await converge(a, b)
    b.edit(() => b.text('undo').insert(b.text('undo').length, '-Bob'))
    await converge(a, b)
    a.undo.undo()
    await converge(a, b)
    assert.equal(a.text('undo').toString(), '원문-Bob')
    a.undo.redo()
    await converge(a, b)
    assert.equal(a.text('undo').toString(), 'Alice-원문-Bob')
  })
  await caseOf('원자적 batch·검증·idempotency·revision 사전 조건', async () => {
    const before = await document(canvas, alice.token)
    await request('POST', `/canvases/${canvas}/commands`, alice.token, command([
      { type: 'patch', id: 'shared', changes: { x: 999 } }, { type: 'delete', id: 'missing' },
    ]), 400)
    const after = await document(canvas, alice.token)
    assert.equal(after.revision, before.revision)
    assert.deepEqual(after.objects, before.objects)
    const idempotencyKey = randomUUID()
    const payload = command([{ type: 'patch', id: 'shared', changes: { title: '한 번만 적용' } }], before.revision, idempotencyKey)
    const first = await request('POST', `/canvases/${canvas}/commands`, alice.token, payload)
    const replay = await request('POST', `/canvases/${canvas}/commands`, alice.token, payload)
    assert.equal(replay.replayed, true); assert.equal(replay.revision, first.revision)
    assert.deepEqual(replay.storage,first.storage);assert.equal(first.storage.server.status,'committed');assert.equal(first.storage.peerDisplay.status,'not-observed')
    await request('POST', `/canvases/${canvas}/commands`, alice.token,
      command([{ type: 'patch', id: 'shared', changes: { x: 3 } }], undefined, idempotencyKey), 409)
    const conflict = await request('POST', `/canvases/${canvas}/commands`, alice.token,
      command([{ type: 'patch', id: 'shared', changes: { x: 2 } }], before.revision), 409)
    assert.equal(conflict.code, 'REVISION_CONFLICT')
    const badDoc = new Y.Doc(); badDoc.getMap('objects'); Y.applyUpdate(badDoc, decoded(first.state ?? (await document(canvas, alice.token)).state))
    badDoc.getMap('objects').get('shared').set('width', 0)
    await request('POST', `/canvases/${canvas}/updates`, alice.token, { update: encoded(Y.encodeStateAsUpdate(badDoc)), idempotencyKey: randomUUID() }, 400)
    badDoc.destroy()
    assert.equal((await document(canvas, alice.token)).revision, first.revision)
  })
  await caseOf('실제 CLI 인증·문맥 조회·변경·JSON export', async () => {
    const login = await cli(['login', '--email', 'alice@example.test', '--password-stdin', '--save'], null, password + '\n')
    assert.equal(login.credentialsSaved, true); assert.equal(login.token, undefined)
    if (process.platform !== 'win32') assert.equal((await stat(path.join(temporary, 'cli/config.json'))).mode & 0o777, 0o600)
    assert((await cli(['project', 'list'])).projects.some(item => item.id === project))
    const commandFile = path.join(temporary, 'agent-command.json')
    await writeFile(commandFile, JSON.stringify(command([{ type: 'create', object: object('agent-created', 'markdown', { text: '기존 에이전트 CLI 변경' }) }])))
    await cli(['apply', '--canvas', canvas, '--input', commandFile])
    await eventually('CLI 변경의 열린 앱 client 반영', () => a.objects.has('agent-created') && b.objects.has('agent-created'))
    const context = await cli(['context', '--canvas', canvas, '--query', '기존 에이전트'])
    assert.equal(context.objects[0].id, 'agent-created')
    assert.equal(context.state, undefined)
    const exportFile = path.join(temporary, 'export.json')
    await cli(['export', '--canvas', canvas, '--output', exportFile])
    const exported = JSON.parse(await readFile(exportFile, 'utf8'))
    assert(exported.state && exported.objects.some(item => item.id === 'agent-created'))
    const wrapped = await processResult('task', ['cli', '--', '--server', base, 'capabilities'])
    assert.equal(wrapped.code, 0)
    assert.equal(JSON.parse(wrapped.stdout).ok, true, 'task cli stdout도 단일 JSON')
    const sentinel = `must-not-echo-${randomUUID()}`
    const badArguments = await processResult('task', ['cli', '--', '--token', sentinel, 'unknown-command'])
    assert.notEqual(badArguments.code, 0)
    assert(!badArguments.stdout.includes(sentinel) && !badArguments.stderr.includes(sentinel), '실패한 CLI args의 token 비노출')
    return { actualBinary: 'target/debug/wa', credentialsInOutput: false, localCredentialFileMode: '0600' }
  })
  await caseOf('plan-feature·review-frame·link-workspace skill 실제 CLI 절차', async () => {
    for (const name of ['plan-feature', 'review-frame', 'link-workspace']) {
      await cli(['skill', 'register', '--name', name, '--path', path.join(ROOT, 'skills', name, 'SKILL.md')])
      assert((await cli(['skill', 'show', name])).content.includes('wa '))
    }
    assert.equal(Object.keys((await cli(['skill', 'list'])).skills).length, 3)
    assert.equal((await cli(['capabilities'])).ai.billingProxy, false)
    assert((await cli(['canvas', 'list', '--project', project])).canvases.some(item => item.id === canvas))
    const context = await cli(['context', '--canvas', canvas, '--ids', 'shared'])
    const planId = randomUUID()
    const planned = object(planId, 'markdown', { title: '기능 인수 조건', text: '요구: 함께 검토\n인수 조건: 두 사용자 결과 수렴',
      data: { relatedIds: ['shared'], reviewedRevision: context.revision } })
    const batchFile = path.join(temporary, 'skill-plan.json')
    await writeFile(batchFile, JSON.stringify(command([{ type: 'create', object: planned }], context.revision)))
    await cli(['apply', '--canvas', canvas, '--input', batchFile])
    const reread = await cli(['context', '--canvas', canvas, '--ids', planId])
    assert.equal(reread.objects[0].data.reviewedRevision, context.revision)
    await cli(['context', '--canvas', canvas, '--unresolved'])
    const commentId = randomUUID()
    const commentFile = path.join(temporary, 'skill-review.json')
    await writeFile(commentFile, JSON.stringify(object(commentId, 'comment', { title: '검토 의견', text: '관찰: CLI 생성과 두 사용자 반영을 확인',
      data: { targetId: planId, reviewedRevision: reread.revision, status: 'open' } })))
    await cli(['object', 'create', '--canvas', canvas, '--input', commentFile, '--expected-revision', reread.revision, '--idempotency-key', randomUUID()])
    const review = await cli(['context', '--canvas', canvas, '--ids', commentId])
    assert.equal(review.objects[0].data.targetId, planId)
    assert((await cli(['context', '--canvas', canvas, '--unresolved'])).objects.some(item => item.id === commentId))
    await eventually('skill 변경의 열린 client 반영', () => a.objects.has(planId) && b.objects.has(commentId))
    const checkout = path.join(temporary, 'checkout')
    assert.equal((await processResult('git', ['-c', 'init.defaultBranch=main', 'init', checkout])).code, 0)
    await writeFile(path.join(checkout, 'source.txt'), 'fixture source\n')
    assert.equal((await processResult('git', ['-C', checkout, 'add', 'source.txt'])).code, 0)
    assert.equal((await processResult('git', ['-C', checkout, '-c', 'user.name=Test', '-c', 'user.email=test@example.test',
      '-c', 'commit.gpgsign=false', '-c', 'core.hooksPath=/dev/null', 'commit', '-m', 'Fixture'])).code, 0)
    const beforeBinding = await cli(['canvas', 'show', canvas])
    const binding = await cli(['workspace', 'attach', '--canvas', canvas, '--workspace', 'fixture', '--path', checkout])
    assert.equal(binding.localOnly, true)
    const bindingStatus = await cli(['workspace', 'status', '--canvas', canvas, '--workspace', 'fixture'])
    assert.match(bindingStatus.sourceRevision, /^[0-9a-f]{40}$/)
    const afterBinding = await cli(['canvas', 'show', canvas])
    assert.equal(afterBinding.revision, beforeBinding.revision)
    assert(!JSON.stringify(afterBinding).includes(checkout), '장치 절대 경로가 공유 문서에 들어가지 않음')
    assert(!JSON.stringify(afterBinding).includes(alice.token), '개인 token이 공유 문서에 들어가지 않음')
    return { registeredSkills: 3, planCreatedAndReadBack: true, revisionLinkedReview: true, actualGitCheckoutBindingLocalOnly: true }
  })
  await caseOf('자산·커스텀 확장 schema·미설치 payload 보존', async () => {
    const content = Buffer.from('공유 첨부 데이터🙂', 'utf8')
    const form = new FormData(); form.set('file', new Blob([content], { type: 'text/plain' }), 'shared.txt')
    assetId = (await request('POST', `/projects/${project}/assets`, alice.token, form)).asset.id
    const response = await fetch(`${base}/api/assets/${assetId}`, { headers: { Authorization: `Bearer ${bob.token}` } })
    assert.equal(response.status, 200); assert.deepEqual(Buffer.from(await response.arrayBuffer()), content)
    await request('GET', `/assets/${assetId}`, outsider.token, undefined, 403)
    const manifest = { id: 'org.workanything.poll', name: 'Poll', version: '1.0.0', schemaVersion: 1, permissions: [],
      fields: [{ key: 'question', type: 'string', required: true }, { key: 'votes', type: 'number', required: true }] }
    await request('POST', '/plugins', alice.token, manifest)
    await request('POST', `/canvases/${canvas}/commands`, alice.token, command([
      { type: 'create', object: object('plugin-object', 'plugin:org.workanything.poll', { data: { question: '함께 결정', votes: 2 } }) },
      { type: 'create', object: object('unknown-plugin', 'plugin:org.uninstalled.widget', { contentVersion: 42, data: { preserve: ['원본', 7] } }) },
      { type: 'create', object: object('attachment', 'image', { data: { assetId, url: `/api/assets/${assetId}` } }) },
    ]))
    const bad = await request('POST', `/canvases/${canvas}/commands`, alice.token,
      command([{ type: 'patch', id: 'plugin-object', changes: { data: { question: 123, votes: 2 } } }]), 400)
    assert.equal(bad.code, 'PLUGIN_SCHEMA')
    await eventually('확장 데이터 두 사용자 반영', () => a.objects.has('unknown-plugin') && b.objects.has('plugin-object'))
    const opaque = a.objects.get('unknown-plugin').get('data')
    // Nested data is now a shared Y.Map. Compare its wire value, never the
    // cyclic Yjs internals (assertion diagnostics can traverse the whole Doc).
    assert.deepEqual(opaque instanceof Y.AbstractType ? opaque.toJSON() : opaque, {
      preserve: ['원본', 7], review: { namespace: 'workanything.review.v1', votes: {}, comments: {} },
    })
  })
  await caseOf('활성 연결 viewer 전환·쓰기 거부·권한 회수', async () => {
    await request('POST', `/projects/${project}/members`, alice.token, { email: 'bob@example.test', role: 'viewer' })
    await eventually('활성 socket viewer 전환', () => b.role === 'viewer')
    const before = await document(canvas, alice.token)
    await request('POST', `/canvases/${canvas}/commands`, bob.token,
      command([{ type: 'patch', id: 'shared', changes: { x: 777 } }]), 403)
    const candidate = new Y.Doc(); candidate.getMap('objects'); Y.applyUpdate(candidate, decoded(before.state))
    candidate.getMap('objects').get('shared').get('text').insert(0, 'FORBIDDEN')
    b.send({ type: 'update', update: encoded(Y.encodeStateAsUpdate(candidate)), idempotencyKey: randomUUID() })
    await eventually('viewer WebSocket 쓰기 거부', () => b.errors.includes('NOT_AUTHORIZED'))
    candidate.destroy()
    assert.equal((await document(canvas, alice.token)).revision, before.revision)
    await request('POST', `/projects/${project}/members`, alice.token, { email: 'bob@example.test', role: 'none' })
    await eventually('회수된 active socket 종료', () => b.socket.readyState === WebSocket.CLOSED)
    await request('GET', `/canvases/${canvas}`, bob.token, undefined, 403)
    await request('POST', `/projects/${project}/members`, alice.token, { email: 'bob@example.test', role: 'editor' })
    b.errors.length = 0
    await b.connect(); await converge(a, b)
    assert.equal(b.role, 'editor')
  })
  await caseOf('저장 성공 ACK 후 프로세스 강제 종료·재시작 복구', async () => {
    a.edit(() => a.text('shared').insert(a.text('shared').length, '-재시작보존'))
    await converge(a, b)
    const before = await document(canvas, alice.token)
    await stopServer('SIGKILL')
    await eventually('종료한 서버의 socket 해제', () => !a.ready && !b.ready)
    await startServer(dataDir, port)
    const after = await document(canvas, alice.token)
    assert.equal(after.revision, before.revision); assert.deepEqual(after.objects, before.objects)
    await Promise.all([a.connect(), b.connect()]); await converge(a, b)
    b.edit(() => b.text('shared').insert(b.text('shared').length, '-재시작후편집'))
    await converge(a, b)
    const history = await request('GET', `/canvases/${canvas}/history`, alice.token)
    assert(history.history.some(item => item.actor === alice.user.id))
    assert(history.history.some(item => item.actor === bob.user.id))
    const locked = await processResult(executable('wa-server'), ['--data-dir', dataDir, 'backup', '--output', path.join(temporary, 'must-not-exist.db')])
    assert.notEqual(locked.code, 0, '실행중 데이터 디렉터리의 별도 writer 거부')
    return { acknowledgedChangesAfterSIGKILL: true, reconnectContinuesEditing: true }
  })
  await caseOf('정지 SQLite 백업·새 디렉터리 복원·계정·권한·자산·확장·재편집', async () => {
    const before = await document(canvas, alice.token)
    await Promise.all([a.disconnect(), b.disconnect()]); await stopServer()
    const backupPath = path.join(temporary, 'backup.db')
    const backup = await processResult(executable('wa-server'), ['--data-dir', dataDir, 'backup', '--output', backupPath])
    assert.equal(backup.code, 0, '정지 백업 성공')
    assert(JSON.parse(backup.stdout).includes.includes('assets'))
    const refused = await processResult(executable('wa-server'), ['--data-dir', dataDir, 'restore', '--input', backupPath])
    assert.notEqual(refused.code, 0, '기존 데이터 복원 덮어쓰기 거부')
    const restore = await processResult(executable('wa-server'), ['--data-dir', restoredDir, 'restore', '--input', backupPath])
    assert.equal(restore.code, 0, '새 디렉터리로 복원 성공')
    await startServer(restoredDir, port)
    const restoredAlice = await request('POST', '/login', null, { email: 'alice@example.test', password })
    const restoredBob = await request('POST', '/login', null, { email: 'bob@example.test', password })
    const restored = await document(canvas, restoredAlice.token)
    assert.equal(restored.revision, before.revision); assert.deepEqual(restored.objects, before.objects)
    assert.equal((await document(canvas, restoredBob.token)).role, 'editor')
    assert.equal((await request('GET', `/projects/${project}/canvases`, restoredAlice.token)).canvases.length, 2)
    assert((await request('GET', '/plugins', restoredAlice.token)).plugins.some(item => item.id === 'org.workanything.poll'))
    const asset = await fetch(`${base}/api/assets/${assetId}`, { headers: { Authorization: `Bearer ${restoredBob.token}` } })
    assert.equal(await asset.text(), '공유 첨부 데이터🙂')
    const ra = new Client(canvas, restoredAlice.token), rb = new Client(canvas, restoredBob.token)
    await Promise.all([ra.connect(), rb.connect()])
    ra.edit(() => ra.text('shared').insert(0, '복원-A-'))
    rb.edit(() => rb.text('shared').insert(0, '복원-B-'))
    await converge(ra, rb)
    assert(ra.text('shared').toString().includes('복원-A-') && ra.text('shared').toString().includes('복원-B-'))
    await Promise.all([ra.disconnect(), rb.disconnect()])
    return { backup: 'offline SQLite single file including asset BLOBs', restoredToNewDirectory: true, originalDataPreserved: true }
  })
  report.status = 'passed'
} catch (error) {
  report.status = 'failed'
  report.error = error.message
  console.error(`FAIL ${error.message}`)
  process.exitCode = 1
} finally {
  for (const client of clients) {
    try { await client.disconnect() } catch { /* Continue cleanup after failed assertions. */ }
    client.destroy()
  }
  await stopServer()
  report.finishedAt = new Date().toISOString()
  report.durationMs = Date.now() - started
  report.passed = report.cases.filter(item => item.status === 'passed').length
  report.failed = report.cases.filter(item => item.status === 'failed').length
  report.sources = {}
  for (const relative of ['Cargo.lock', 'package-lock.json', 'scripts/tests/e2e.mjs']) {
    try { report.sources[relative] = createHash('sha256').update(await readFile(path.join(ROOT, relative))).digest('hex') } catch { /* Missing inputs are already reported above. */ }
  }
  report.binaries = {}
  for (const binary of ['wa', 'wa-server']) {
    try { report.binaries[binary] = createHash('sha256').update(await readFile(executable(binary))).digest('hex') } catch { /* Startup already reports absent executables. */ }
  }
  await writeFile(path.join(evidenceDir, 'e2e.json'), JSON.stringify(report, null, 2) + '\n', { encoding: 'utf8', flag: 'wx' })
  await rm(temporary, { recursive: true, force: true })
  console.log(`Evidence: ${path.relative(ROOT, path.join(evidenceDir, 'e2e.json'))}`)
}
