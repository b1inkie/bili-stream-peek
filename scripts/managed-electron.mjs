import { _electron as electron } from 'playwright'
import { call, pathsFor, json, root, alive } from '../.dev-services/runtime.mjs'
import { resolve } from 'node:path'

/** 所有真实窗口验收必须位于 Portkeeper 的 ui-check 进程树内。 */
async function requireManagedCheck() {
  const settings = process.env.PEEK_MANAGED_CHECK ? JSON.parse(process.env.PEEK_MANAGED_CHECK) : undefined
  if (!settings || settings.parentPid !== process.ppid) throw new Error('请用 npm run test:ui 经 Portkeeper 验收，禁止直接启动测试窗口')
  const state = await json(pathsFor('ui-check', 'ui-check').state)
  if (!state || state.runId !== settings.runId || state.instance !== settings.instance || state.workerPid !== process.ppid) throw new Error('Portkeeper ui-check 身份不匹配；未启动窗口')
  const identity = await call(state.pipe, state.token, 'identity')
  if (identity.runId !== state.runId || identity.root !== root || identity.workerPid !== process.ppid) throw new Error('Portkeeper 控制身份验证失败')
  for (const service of ['preview', 'ai-test']) {
    const current = await json(pathsFor(service, service).state)
    if (current && [current.pid, current.workerPid, current.mainPid].some(pid => pid && alive(pid))) throw new Error('已有项目窗口，请复用当前受管窗口检查；禁止并开第二个验收窗口')
  }
  return settings
}

let activeApp, stopping = false
process.on('message', message => {
  if (message?.type === 'stop') { stopping = true; void activeApp?.close().catch(() => {}) }
})
export async function launchManagedElectron(options) {
  const settings = await requireManagedCheck()
  if (stopping) throw new Error('验收已被管理器停止')
  const args = options.args?.[0] === '.' ? [resolve(settings.output, 'main/index.js'), ...options.args.slice(1)] : options.args
  activeApp = await electron.launch({ ...options, args })
  if (stopping) { await activeApp.close(); throw new Error('验收已被管理器停止') }
  return activeApp
}
export function finishManagedCheck() {
  if (process.connected) process.disconnect()
}
