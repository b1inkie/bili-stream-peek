import { spawn, spawnSync } from 'node:child_process'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import assert from 'node:assert/strict'
import { createServer } from 'node:net'
import { root, json, call, pathsFor, delay, alive } from './runtime.mjs'

const cli = process.env.PORTKEEPER_CLI || 'D:/ai/service_port_conflict/src-tauri/target/debug/portkeeper-cli.exe'
const output = resolve(root, '_ai_work/portkeeper')
await mkdir(output, { recursive: true })
function pk(args) {
  const result = spawnSync(cli, args, { encoding: 'utf8', windowsHide: true, cwd: root })
  const value = JSON.parse((result.stdout || result.stderr).trim())
  if (!value.ok || result.status !== 0) throw new Error(JSON.stringify(value))
  return value.data
}
const paths = pathsFor('ai-test', 'ai-test')
const pipe = runId => String.fromCharCode(92).repeat(2) + '.PS'.replace('PS', String.fromCharCode(92)) + 'pipe' + String.fromCharCode(92) + `peek-main-${runId}`
const initial = pk(['list']).filter(item => item.projectId !== 'bili-stream-peek')
let instance
const results = []
async function ready() {
  const until = Date.now() + 45000
  while (Date.now() < until) {
    const state = await json(paths.state)
    if (state?.mainPid) try {
      const identity = await call(state.pipe, state.token, 'identity')
      const status = await call(pipe(state.runId), state.token, 'status')
      assert.equal(status.page.title, 'Bili Stream Peek')
      assert.equal(status.page.bridge, 'object')
      assert.equal(status.page.node, 'undefined')
      assert.equal(status.page.url, `http://127.0.0.1:${state.port}/`)
      const response = await fetch(`http://127.0.0.1:${state.port}`)
      assert.equal(response.status, 200)
      return { state, identity, status }
    } catch {}
    await delay(150)
  }
  throw new Error('服务业务就绪验证超时')
}
function direct(port) {
  return spawn(process.execPath, ['.dev-services/start.mjs', '--service', 'ai-test', '--name', 'ai-test', '--port', String(port), '--instance', instance.id], { cwd: root, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] })
}
try {
  // ai-test 是本任务专用逻辑实例，不操作 preview 或其他项目。
  if (pk(['list']).some(item => item.projectId === 'bili-stream-peek' && item.serviceId === 'ai-test' && item.status === 'processRunning')) throw new Error('已有 ai-test 实例，拒绝复用或停止非本次创建的实例；请先确认其用途')
  instance = pk(['start', 'bili-stream-peek', 'ai-test', 'ai-test'])
  let current = await ready()
  results.push({ step: 'ready', id: instance.id, pid: instance.pid, port: instance.ports.http, page: current.status.page })
  const reused = pk(['start', 'bili-stream-peek', 'ai-test', 'ai-test'])
  assert.equal(reused.id, instance.id)
  results.push({ step: 'reuse-is-not-restart', id: reused.id })
  // 只直接调用短时停止辅助程序；正常长时服务仍由 PK 托管。
  const wrong = spawnSync(process.execPath, ['.dev-services/stop.mjs', '--service', 'ai-test', '--name', 'ai-test', '--port', String(instance.ports.http), '--instance', 'wrong-instance'], { cwd: root, encoding: 'utf8', windowsHide: true })
  assert.notEqual(wrong.status, 0)
  assert.equal(alive(current.state.pid), true)
  results.push({ step: 'reject-wrong-identity', message: wrong.stderr.trim() })
  pk(['stop', instance.id])
  assert.equal(alive(current.state.pid), false)
  results.push({ step: 'stop', ok: true })
  instance = pk(['start', 'bili-stream-peek', 'ai-test', 'ai-test'])
  current = await ready()
  results.push({ step: 'new-start', id: instance.id, pid: current.state.pid, port: current.state.port })
  // 并发直接调用仅用于有限重启验收，沿用已分配端口和同名身份，不另开长期服务。
  const runs = [direct(current.state.port), direct(current.state.port)]
  const text = ['', '']
  runs.forEach((child, index) => { child.stdout.on('data', data => { text[index] += data }); child.stderr.on('data', data => { text[index] += data }) })
  const until = Date.now() + 90000
  let final
  while (Date.now() < until) {
    const state = await json(paths.state)
    if (state && state.pid !== current.state.pid && runs.some(child => child.exitCode !== null)) {
      try { const identity = await call(state.pipe, state.token, 'identity'); if (identity.mainPid) { final = state; break } } catch {}
    }
    await delay(200)
  }
  if (!final) throw new Error(`并发重启失败：${text.join('\n')}`)
  assert.equal(alive(current.state.pid), false)
  assert.equal(runs.filter(child => child.exitCode === null).length, 1)
  results.push({ step: 'concurrent-direct-restart', pid: final.pid, port: final.port })
  const stop = spawnSync(process.execPath, ['.dev-services/stop.mjs', '--service', 'ai-test', '--name', 'ai-test', '--port', String(final.port), '--instance', instance.id], { encoding: 'utf8', windowsHide: true, cwd: root, timeout: 10000 })
  if (stop.status !== 0) throw new Error(stop.stderr || stop.stdout)
  assert.equal(alive(final.pid), false)
  // 人为占用登记首选端口，验证管理器重分配后整个开发 URL/监听仍同步。
  const definition = JSON.parse(await readFile(resolve(root, 'dev-services.json'), 'utf8'))
  const preferred = definition.services.find(service => service.id === 'ai-test').ports[0].preferred
  const blocker = createServer()
  await new Promise((resolve, reject) => { blocker.once('error', reject); blocker.listen(preferred, '127.0.0.1', resolve) })
  try {
    instance = pk(['start', 'bili-stream-peek', 'ai-test', 'ai-test'])
    assert.notEqual(instance.ports.http, preferred)
    current = await ready()
    assert.equal(current.state.port, instance.ports.http)
    results.push({ step: 'dynamic-port-allocation', occupied: preferred, actual: instance.ports.http, url: current.status.page.url })
    pk(['stop', instance.id])
    assert.equal(alive(current.state.pid), false)
  } finally { await new Promise(resolve => blocker.close(resolve)) }
  const unchanged = pk(['list']).filter(item => item.projectId !== 'bili-stream-peek')
  assert.deepEqual(unchanged, initial)
  results.push({ step: 'other-projects-unchanged', ok: true })
  await writeFile(join(output, 'verification.json'), JSON.stringify({ ok: true, results }, null, 2))
  console.log(JSON.stringify({ ok: true, results }, null, 2))
} catch (error) {
  await writeFile(join(output, 'verification-failed.json'), JSON.stringify({ ok: false, error: error.stack, results }, null, 2))
  console.error(error.stack)
  process.exitCode = 1
}
