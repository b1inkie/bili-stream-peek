import { build } from 'electron-vite'
import { fork } from 'node:child_process'
import { root } from './runtime.mjs'
import { resolve } from 'node:path'

const settings = JSON.parse(process.env.PEEK_SERVICE_SETTINGS)
let child, stopping = false
process.on('message', message => {
  if (message?.type === 'stop') { stopping = true; if (child?.connected) child.send({ type: 'stop' }) }
})
try {
  process.chdir(root)
  process.env.PEEK_DEV_OUT = settings.output
  await build({ root })
  if (stopping) throw new Error('验收已取消')
  process.send?.({ type: 'ready' })
  let failed = false
  for (const script of ['quality-smoke.mjs', 'pause-smoke.mjs']) {
    if (stopping) break
    const env = { ...process.env, PEEK_MANAGED_CHECK: JSON.stringify({ parentPid: process.pid, runId: settings.runId, instance: settings.instance, output: settings.output }) }
    delete env.ELECTRON_RUN_AS_NODE
    child = fork(resolve(root, 'scripts', script), [], { cwd: root, env, windowsHide: true, stdio: ['inherit', 'inherit', 'inherit', 'ipc'] })
    process.send?.({ type: 'child', mainPid: child.pid })
    const code = await new Promise((resolve, reject) => { child.once('error', reject); child.once('exit', code => resolve(code)) })
    child = undefined
    if (code !== 0) { failed = true; break }
  }
  process.exitCode = failed ? 1 : stopping ? 130 : 0
} catch (error) {
  console.error('[ui-check]', error.stack || error.message)
  process.exitCode = 1
  process.send?.({ type: 'failure', error: error.message })
} finally { if (process.connected) process.disconnect() }
