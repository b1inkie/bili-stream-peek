import { fork } from 'node:child_process'
import { createServer } from 'node:net'
import { randomUUID } from 'node:crypto'
import { resolve, join } from 'node:path'
import { rm } from 'node:fs/promises'
import { root, argumentsOf, pathsFor, lock, json, atomic, stopOwned, descendants, processIdentities, expectedProcessesForState, remainingOwnedProcesses, delay } from './runtime.mjs'

const options = argumentsOf()
const paths = pathsFor(options.service, options.name)
let unlock, worker, server, state, stopping = false
let exited
async function clean() {
  const current = await json(paths.state)
  if (state && current?.runId === state.runId) {
    const expected = expectedProcessesForState(current)
    // 先按旧身份筛根，再采子树；不能将复用的worker PID及其外部子进程重新登记为本项目。
    const roots = remainingOwnedProcesses(expected)
    const tree = current.resources || descendants(roots.map(item => item.pid))
    const originals = new Map(expected.map(item => [item.pid, item]))
    let resources = remainingOwnedProcesses(tree.filter(item => item.pid !== process.pid).map(item => ({ ...item, ...originals.get(item.pid) })))
    // 子进程 exit 后，系统辅助进程可能稍晚退出；有限等待后仍存活才报残留，不忽略资源。
    const deadline = Date.now() + 1200
    while (resources.length && Date.now() < deadline) {
      await delay(80)
      resources = remainingOwnedProcesses(resources)
    }
    if (resources.length) {
      await atomic(paths.state, { ...current, resources })
      console.error(`[service] 资源未完全退出，已保留记录：${JSON.stringify(resources)}`)
      process.exitCode = 1
    } else await rm(paths.state)
  }
  server?.close()
}
function stop() {
  if (stopping) return
  stopping = true
  if (worker?.connected) worker.send({ type: 'stop' })
}
try {
  unlock = await lock(paths)
  const old = await json(paths.state)
  if (old) await stopOwned(paths, { service: options.service, name: options.name, port: old.port })
  const runId = randomUUID(), token = randomUUID()
  state = { root, service: options.service, name: options.name, port: options.port, instance: options.instance || `direct-${runId}`, runId, token, pid: process.pid, pipe: `\\\\.\\pipe\\peek-service-${runId}` }
  state.processIdentities = processIdentities([process.pid])
  server = createServer(socket => {
    let buffer = ''
    socket.setEncoding('utf8')
    socket.on('error', () => {})
    socket.on('data', data => {
      buffer += data
      if (buffer.length > 8192) { socket.destroy(); return }
      if (!buffer.includes('\n')) return
      try {
        const command = JSON.parse(buffer.split('\n')[0])
        if (command.token !== token) throw new Error('控制凭据不匹配')
        if (command.command === 'identity') socket.end(JSON.stringify({ ok: true, ...state, token: undefined }) + '\n')
        else if (command.command === 'stop') { socket.end('{"ok":true}\n'); setImmediate(stop) }
        else throw new Error('未知控制命令')
      } catch (error) { socket.end(JSON.stringify({ ok: false, error: error.message }) + '\n') }
    })
  })
  await new Promise((resolve, reject) => { server.once('error', reject); server.listen(state.pipe, resolve) })
  await atomic(paths.state, state)
  const env = { ...process.env, PEEK_SERVICE_SETTINGS: JSON.stringify({ ...state, output: join(paths.directory, 'out'), directory: paths.directory, userData: join(paths.directory, 'user-data') }) }
  delete env.ELECTRON_RUN_AS_NODE
  // fork 保留前台进程树、stdio 和 IPC；不 detached，不弹控制台。
  worker = fork(resolve(root, options.service === 'ui-check' ? '.dev-services/check-worker.mjs' : '.dev-services/worker.mjs'), [], { cwd: root, env, stdio: ['inherit', 'inherit', 'inherit', 'ipc'], windowsHide: true })
  state.workerPid = worker.pid
  // 先监听exit，避免采集创建时间期间worker已退出却漏掉事件。
  exited = new Promise((resolve, reject) => { worker.once('error', reject); worker.once('exit', (code, signal) => resolve({ code, signal })) })
  state.processIdentities.push(...processIdentities([worker.pid]))
  const workerRecorded = atomic(paths.state, state)
  process.on('SIGINT', stop); process.on('SIGTERM', stop)
  const ready = new Promise((resolve, reject) => {
    const timeout = setTimeout(() => reject(new Error('启动就绪超时，保留身份记录以便核查')), 45000)
    worker.on('message', async message => {
      try {
        await workerRecorded
        if (message.mainPid && (message.type === 'child' || message.type === 'ready')) {
          state.mainPid = message.mainPid
          if (!state.processIdentities.some(item => item.pid === message.mainPid)) state.processIdentities.push(...processIdentities([message.mainPid]))
          await atomic(paths.state, state)
        }
        if (message.type === 'ready') { clearTimeout(timeout); resolve() }
        if (message.type === 'failure') { clearTimeout(timeout); reject(new Error(message.error)) }
        if (message.type === 'stop-failed') console.error('[service]', message.error)
      } catch (error) { clearTimeout(timeout); reject(error) }
    })
    exited.then(() => { clearTimeout(timeout); reject(new Error('服务在就绪前退出')) })
  })
  await workerRecorded
  await ready
  await unlock(); unlock = undefined
  const result = await exited
  await clean()
  if (!process.exitCode) process.exitCode = result.code ?? (stopping ? 0 : 1)
  if (options.service === 'ui-check') await atomic(join(paths.directory, 'result.json'), { instance: state.instance, runId: state.runId, ok: process.exitCode === 0, exitCode: process.exitCode })
} catch (error) {
  console.error('[service]', error.stack || error.message)
  process.exitCode = 1
  if (!worker || worker.exitCode !== null) await clean()
  else { console.error('[service] 子进程仍存在，保留控制信息；未强杀或另起实例'); stop() }
} finally { await unlock?.() }
