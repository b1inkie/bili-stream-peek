import { spawnSync } from 'node:child_process'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { root, pathsFor, delay } from './runtime.mjs'

const cli = process.env.PORTKEEPER_CLI || 'D:/ai/service_port_conflict/src-tauri/target/debug/portkeeper-cli.exe'
function pk(args) {
  const result = spawnSync(cli, args, { cwd: root, encoding: 'utf8', windowsHide: true })
  const value = JSON.parse((result.stdout || result.stderr).trim())
  if (result.status !== 0 || !value.ok) throw new Error(`${value.code || 'PORTKEEPER'}: ${value.error || '操作失败'}`)
  return value.data
}
let instance, finished = false
try {
  const existing = pk(['list']).filter(item => item.projectId === 'bili-stream-peek' && item.status === 'processRunning')
  if (existing.length) throw new Error('已有本项目受管实例在运行，请直接在现有窗口检查；未另开或停止任何实例。需要隔离回归时，先获用户同意关闭现有窗口。')
  instance = pk(['start', 'bili-stream-peek', 'ui-check', 'ui-check'])
  console.log(`[ui-check] Portkeeper ${instance.id}；无监听端口`)
  const file = join(pathsFor('ui-check', 'ui-check').directory, 'result.json')
  const deadline = Date.now() + 120000
  while (Date.now() < deadline) {
    let report
    try { report = JSON.parse(await readFile(file, 'utf8')) } catch (error) { if (error.code !== 'ENOENT') throw error }
    if (report?.instance === instance.id) {
      const running = pk(['list']).some(item => item.id === instance.id && item.status === 'processRunning')
      if (!running) {
        finished = true
        console.log(JSON.stringify({ ...report, resultFile: file }, null, 2))
        if (!report.ok) throw new Error('UI 定向验收失败，请检查 Portkeeper logs')
        break
      }
    }
    await delay(250)
  }
  if (!finished) throw new Error('UI 定向验收超时')
} catch (error) {
  console.error(error.message)
  if (instance) console.error(JSON.stringify(pk(['logs', instance.id]), null, 2))
  process.exitCode = 1
} finally {
  if (instance && !finished) {
    const running = pk(['list']).some(item => item.id === instance.id && item.status === 'processRunning')
    if (running) pk(['stop', instance.id])
  }
}
