import { createServer } from 'vite'
import react from '@vitejs/plugin-react'
import { build } from 'electron-vite'
import { spawn } from 'node:child_process'
import { createRequire } from 'node:module'
import { resolve } from 'node:path'
import { root, call, delay } from './runtime.mjs'
const require = createRequire(import.meta.url)
const settings = JSON.parse(process.env.PEEK_SERVICE_SETTINGS)
let vite, child, closing = false, childExited
const mainPipe = `\\\\.\\pipe\\peek-main-${settings.runId}`
async function shutdown() {
  if (closing) return
  closing = true
  try {
    if (child && child.exitCode === null && child.signalCode === null) {
      await call(mainPipe, settings.token, 'stop')
    }
    // 主执行链等待 childExited 后统一关闭 Vite/IPC，避免重复 disconnect 和计时器拖住退出。
  } catch (error) {
    console.error('[service] 安全关闭失败：', error.message)
    if (process.connected) process.send({ type: 'stop-failed', error: error.message })
    closing = false
  }
}
process.on('message', message => { if (message?.type === 'stop') void shutdown() })
process.on('SIGTERM', () => void shutdown())
process.on('SIGINT', () => void shutdown())
try {
  process.chdir(root)
  process.env.PEEK_DEV_OUT = settings.output
  process.env.PEEK_PORT = String(settings.port)
  await build({ root })
  if (closing) process.exit(0)
  vite = await createServer({
    configFile: false, root: resolve(root, 'src/renderer'), plugins: [react()],
    cacheDir: resolve(settings.directory, 'vite-cache'),
    server: { host: '127.0.0.1', port: settings.port, strictPort: true },
    clearScreen: false
  })
  await vite.listen()
  const env = { ...process.env, ELECTRON_RENDERER_URL: `http://127.0.0.1:${settings.port}`, PEEK_USER_DATA: settings.userData, PEEK_CONTROL_PIPE: mainPipe, PEEK_CONTROL_TOKEN: settings.token, PEEK_RUN_ID: settings.runId }
  delete env.ELECTRON_RUN_AS_NODE
  child = spawn(require('electron'), [resolve(settings.output, 'main/index.js')], { cwd: root, stdio: 'inherit', env, windowsHide: true })
  childExited = new Promise((resolve, reject) => { child.once('error', reject); child.once('exit', (code, signal) => resolve({ code, signal })) })
  process.send?.({ type: 'child', mainPid: child.pid })
  const deadline = Date.now() + 20000
  while (Date.now() < deadline) {
    if (child.exitCode !== null || child.signalCode !== null) throw new Error('Electron 在启动就绪前退出')
    try {
      const identity = await call(mainPipe, settings.token, 'identity', 700)
      if (identity.runId !== settings.runId || identity.pid !== child.pid) throw new Error('Electron 控制身份不匹配')
      process.send?.({ type: 'ready', mainPid: child.pid })
      console.log(`[service] READY ${settings.service}/${settings.name} http://127.0.0.1:${settings.port}`)
      break
    } catch { await delay(100) }
  }
  if (Date.now() >= deadline) throw new Error('Electron 控制通道未就绪')
  const result = await childExited
  await vite.close()
  if (!closing && result.code) process.exitCode = result.code
  if (process.connected) process.disconnect()
} catch (error) {
  console.error('[service] 启动失败：', error.stack || error.message)
  await vite?.close()
  process.send?.({ type: 'failure', error: error.message })
  process.exitCode = 1
  if (!child && process.connected) process.disconnect()
}
