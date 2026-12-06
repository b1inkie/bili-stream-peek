import { createConnection } from 'node:net'
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { createHash, randomUUID } from 'node:crypto'
import { fileURLToPath } from 'node:url'
import { resolve, join } from 'node:path'
import { execFileSync } from 'node:child_process'
import { serviceProcessTree } from './process-tree.mjs'

export function descendants(pid) {
  const script = `$observer=$PID; $items=@(Get-CimInstance Win32_Process | Select-Object ProcessId,ParentProcessId,Name); ConvertTo-Json -Compress -InputObject @{observerPid=$observer;items=$items}`
  const text = execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script], { encoding: 'utf8', windowsHide: true, timeout: 3000 })
  const snapshot = JSON.parse(text)
  return serviceProcessTree(snapshot.items, pid, snapshot.observerPid)
}

export const root = resolve(fileURLToPath(new URL('..', import.meta.url)))
export const delay = ms => new Promise(resolve => setTimeout(resolve, ms))
export function argumentsOf(args = process.argv.slice(2)) {
  const values = {}
  for (let index = 0; index < args.length; index += 2) {
    if (!args[index].startsWith('--') || !args[index + 1]) throw new Error('参数必须为 --name value 格式')
    values[args[index].slice(2)] = args[index + 1]
  }
  const service = values.service || 'preview', name = values.name || service
  if (![service, name].every(value => /^[a-z0-9-]{1,48}$/.test(value))) throw new Error('service/name 只允许小写字母、数字与连字符')
  const port = values.port === undefined ? undefined : Number(values.port)
  if (service === 'ui-check' ? port !== undefined : (!Number.isInteger(port) || port < 1024 || port > 65535)) throw new Error(service === 'ui-check' ? 'ui-check 不监听端口，不应传入 --port' : '必须通过 --port 传入分配的端口（1024–65535）')
  return { service, name, port, instance: values.instance }
}
export function pathsFor(service, name) {
  const key = createHash('sha256').update(`${root.toLowerCase()}|${service}|${name}`).digest('hex').slice(0, 24)
  const directory = join(root, '_ai_work', 'dev-services', `${service}-${name}`)
  return { key, directory, state: join(directory, 'state.json'), lock: join(directory, 'operation.lock') }
}
export function alive(pid) {
  if (!Number.isInteger(pid) || pid <= 0) return false
  try { process.kill(pid, 0); return true } catch (error) { if (error.code === 'ESRCH') return false; throw error }
}
export async function json(file) {
  try { return JSON.parse(await readFile(file, 'utf8')) } catch (error) { if (error.code === 'ENOENT') return null; throw error }
}
export async function atomic(file, value) {
  const temp = `${file}.${randomUUID()}.tmp`
  await writeFile(temp, JSON.stringify(value, null, 2))
  await rename(temp, file)
}
export async function lock(paths) {
  await mkdir(paths.directory, { recursive: true })
  const owner = randomUUID(), until = Date.now() + 60000
  while (true) {
    try {
      await mkdir(paths.lock)
      await writeFile(join(paths.lock, 'owner.json'), JSON.stringify({ pid: process.pid, owner }))
      return async () => {
        const current = await json(join(paths.lock, 'owner.json'))
        if (current?.owner === owner) await rm(paths.lock, { recursive: true })
      }
    } catch (error) {
      if (error.code !== 'EEXIST') throw error
      const previous = await json(join(paths.lock, 'owner.json'))
      if (previous && !alive(previous.pid)) {
        // 仅移除已确认入口进程不存在的操作锁；服务身份记录另行验证。
        const again = await json(join(paths.lock, 'owner.json'))
        if (again?.owner === previous.owner) await rm(paths.lock, { recursive: true })
      } else {
        if (Date.now() >= until) throw new Error('同名实例操作锁等待超时；未覆盖现场或强杀进程')
        await delay(100)
      }
    }
  }
}
export function call(pipe, token, command, timeout = 2500) {
  return new Promise((resolve, reject) => {
    const socket = createConnection(pipe), timer = setTimeout(() => socket.destroy(new Error('控制通道超时')), timeout)
    let data = ''
    socket.setEncoding('utf8')
    socket.once('connect', () => socket.write(JSON.stringify({ token, command }) + '\n'))
    socket.on('data', chunk => {
      data += chunk
      if (data.length > 65536) { socket.destroy(new Error('控制响应过大')); return }
      if (data.includes('\n')) {
        try { const result = JSON.parse(data.split('\n')[0]); if (!result.ok) throw new Error(result.error || '控制操作失败'); resolve(result) }
        catch (error) { reject(error) }
        socket.end()
      }
    })
    socket.once('error', reject)
    socket.once('close', () => clearTimeout(timer))
    socket.once('end', () => { if (!data.includes('\n')) reject(new Error('控制通道未返回完整响应')) })
  })
}
function verify(state, expected) {
  if (state.root !== root || state.service !== expected.service || state.name !== expected.name || state.port !== expected.port || (expected.instance && state.instance !== expected.instance)) throw new Error('实例身份或端口不匹配；未停止任何进程')
}
export async function stopOwned(paths, expected) {
  const state = await json(paths.state)
  if (!state) return { stopped: false }
  verify(state, expected)
  if (!alive(state.pid)) {
    const remaining = [...(state.resources || []), { pid: state.workerPid }, { pid: state.mainPid }].filter(item => item.pid && alive(item.pid))
    if (remaining.length) throw new Error(`入口已退出，但资源仍存活：${JSON.stringify(remaining)}；保留现场，不启动新实例`)
    if ((await json(paths.state))?.runId === state.runId) await rm(paths.state)
    return { stopped: false }
  }
  const identity = await call(state.pipe, state.token, 'identity')
  if (identity.runId !== state.runId || identity.pid !== state.pid || identity.root !== root || identity.service !== state.service || identity.name !== state.name) throw new Error('控制通道身份验证失败')
  const tree = descendants(state.pid)
  await atomic(paths.state, { ...state, resources: tree })
  await call(state.pipe, state.token, 'stop')
  const deadline = Date.now() + 4000
  while (Date.now() < deadline) {
    if (!tree.some(item => alive(item.pid))) {
      if ((await json(paths.state))?.runId === state.runId) await rm(paths.state)
      return { stopped: true }
    }
    await delay(80)
  }
  throw new Error(`原实例进程树未确认退出：${JSON.stringify(tree.filter(item => alive(item.pid)))}；未强杀，也不继续启动`)
}
