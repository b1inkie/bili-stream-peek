import { app, BrowserWindow, clipboard, ipcMain, net, protocol, session } from 'electron'
import { join, resolve, sep } from 'node:path'
import { pathToFileURL } from 'node:url'
import { z } from 'zod'
import { LiveService, RoomPlaybackError } from './bilibili'
import { WorkspaceStore } from './storage'
import { startDevControl } from './dev-control'
import { qualitySchema, roomIdSchema, workspaceSchema, type Result } from '../shared/contracts'
import { roomInputSchema } from '../shared/room-input'
import { roomAddressRequestSchema } from '../shared/room-address'
import { createAccountService } from './accounts/electron'
import type { AccountService } from './accounts/service'
import { AccountError } from './accounts/model'
import { accountIdSchema, loginIdSchema, type AccountResult } from '../shared/accounts'

protocol.registerSchemesAsPrivileged([
  { scheme: 'peek', privileges: { standard: true, secure: true, supportFetchAPI: true } },
  { scheme: 'bili-media', privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true, stream: true } }
])
app.setName('Bili Stream Peek')
if (process.env.PEEK_USER_DATA) app.setPath('userData', resolve(process.env.PEEK_USER_DATA))
const single = app.requestSingleInstanceLock()
if (!single) app.quit()

let window: BrowserWindow | null = null
let store: WorkspaceStore
let accounts: AccountService
const live = new LiveService()
const devURL = !app.isPackaged ? process.env.ELECTRON_RENDERER_URL : undefined
const csp = "default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; font-src 'self'; connect-src 'self' bili-media:; media-src blob: bili-media:; worker-src 'self' blob:; object-src 'none'; base-uri 'none'; form-action 'none'; frame-src 'none'"

let quitting = false
function isAppURL(value: string): boolean {
  try {
    const url = new URL(value)
    if (url.protocol === 'peek:' && url.hostname === 'app') return true
    return !!devURL && url.origin === new URL(devURL).origin
  } catch { return false }
}
function verifySender(event: Electron.IpcMainInvokeEvent): void {
  if (!window || event.sender !== window.webContents || event.senderFrame !== window.webContents.mainFrame || !isAppURL(event.senderFrame.url)) throw new Error('不受信任的调用来源')
}
async function result<T>(operation: () => Promise<T>): Promise<Result<T>> {
  try { return { ok: true, data: await operation() } }
  catch (error) {
    return { ok: false, error: error instanceof z.ZodError ? '输入参数无效' : error instanceof Error ? error.message : '操作失败，请重试', ...(error instanceof RoomPlaybackError ? { liveState: error.liveState } : {}) }
  }
}

// 认证错误单独收口：绝不把网络异常URL、响应体或Cookie带到界面/日志。
async function accountResult<T>(operation: () => Promise<T>): Promise<AccountResult<T>> {
  try { return { ok: true, data: await operation() } }
  catch (error) { return { ok: false, error: error instanceof AccountError ? error.message : error instanceof z.ZodError ? '账号操作参数无效' : '账号操作失败，请稍后重试' } }
}
async function createWindow(): Promise<void> {
  const privateSession = session.fromPartition('peek-isolated')
  await privateSession.clearStorageData()
  privateSession.setPermissionRequestHandler((_contents, _permission, callback) => callback(false))
  privateSession.setPermissionCheckHandler(() => false)
  privateSession.webRequest.onBeforeRequest((details, callback) => {
    const url = new URL(details.url)
    const allowed = ['peek:', 'bili-media:', 'blob:', 'devtools:'].includes(url.protocol) ||
      (!!devURL && (url.origin === new URL(devURL).origin || (url.protocol === 'ws:' && url.host === new URL(devURL).host)))
    callback({ cancel: !allowed })
  })
  privateSession.protocol.handle('bili-media', request => live.handle(request))
  const root = resolve(__dirname, '../renderer')
  privateSession.protocol.handle('peek', async request => {
    const url = new URL(request.url)
    if (url.hostname !== 'app' || request.method !== 'GET') return new Response('Not found', { status: 404 })
    try {
      const relative = decodeURIComponent(url.pathname === '/' ? '/index.html' : url.pathname)
      const file = resolve(root, `.${relative}`)
      if (!file.startsWith(root + sep)) return new Response('Forbidden', { status: 403 })
      const response = await net.fetch(pathToFileURL(file).href)
      return new Response(response.body, { status: response.status, headers: { 'Content-Type': response.headers.get('Content-Type') || 'application/octet-stream', 'Content-Security-Policy': csp, 'X-Content-Type-Options': 'nosniff' } })
    } catch { return new Response('Not found', { status: 404 }) }
  })
  window = new BrowserWindow({
    title: 'Bili Stream Peek', width: 1380, height: 900, minWidth: 900, minHeight: 620,
    frame: false, transparent: true, hasShadow: false, roundedCorners: true, show: false,
    backgroundColor: '#00000000',
    webPreferences: { preload: join(__dirname, '../preload/index.cjs'), partition: 'peek-isolated', sandbox: true, contextIsolation: true, nodeIntegration: false, webSecurity: true, devTools: !app.isPackaged }
  })
  window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
  window.webContents.on('will-navigate', (event, url) => { if (!isAppURL(url)) event.preventDefault() })
  window.webContents.on('will-attach-webview', event => event.preventDefault())
  window.on('closed', () => { live.dispose(); window = null })
  window.once('ready-to-show', () => {
    if (process.env.PEEK_RUN_ID) window?.showInactive()
    else window?.show()
  })
  if (devURL) await window.loadURL(devURL)
  else await window.loadURL('peek://app/index.html')
}

if (single) app.whenReady().then(async () => {
  store = new WorkspaceStore(join(app.getPath('userData'), 'workspace.json'))
  accounts = createAccountService(app.getPath('userData'))
  const accountHandle = (channel: string, operation: (value: unknown) => Promise<unknown>) => ipcMain.handle(channel, (event, value: unknown) => {
    verifySender(event)
    return accountResult(() => operation(value))
  })
  accountHandle('accounts:list', () => accounts.list())
  accountHandle('accounts:login-start', () => accounts.startLogin())
  accountHandle('accounts:login-poll', id => accounts.pollLogin(loginIdSchema.parse(id)))
  accountHandle('accounts:login-cancel', id => accounts.cancelLogin(loginIdSchema.parse(id)))
  accountHandle('accounts:select', id => accounts.select(accountIdSchema.parse(id)))
  accountHandle('accounts:remove', id => accounts.remove(accountIdSchema.parse(id)))
  accountHandle('accounts:validate', id => accounts.validate(accountIdSchema.parse(id)))
  ipcMain.handle('workspace:load', event => { verifySender(event); return result(() => store.load()) })
  ipcMain.handle('workspace:save', (event, value: unknown) => { verifySender(event); return result(async () => { await store.save(workspaceSchema.parse(value)); return null }) })
  ipcMain.handle('room:lookup', (event, value: unknown) => {
    verifySender(event)
    return result(async () => live.lookup(roomInputSchema.parse(value)))
  })
  ipcMain.handle('room:status', (event, value: unknown) => {
    verifySender(event)
    return result(async () => live.checkStatus(roomIdSchema.parse(value)))
  })
  ipcMain.handle('room:copy-address', (event, value: unknown) => {
    verifySender(event)
    return result(async () => {
      const { roomId, kind } = roomAddressRequestSchema.parse(value)
      const address = await live.roomAddress(roomId, kind)
      clipboard.writeText(address)
      return null
    })
  })
  ipcMain.handle('room:resolve', (event, value: unknown) => {
    verifySender(event)
    return result(async () => { const { id, quality } = z.object({ id: roomIdSchema, quality: qualitySchema }).parse(value); return live.resolve(id, quality) })
  })
  ipcMain.handle('stream:release', (event, token: unknown) => { verifySender(event); if (typeof token === 'string') live.release(token) })
  ipcMain.handle('window:action', (event, action: unknown) => {
    verifySender(event)
    if (action === 'minimize') window?.minimize()
    if (action === 'maximize') { if (window?.isMaximized()) window.unmaximize(); else window?.maximize() }
    if (action === 'close') window?.close()
  })
  await createWindow()
  await startDevControl()
}).catch(error => { console.error('应用启动失败：', error); app.quit() })
app.on('second-instance', () => { window?.restore(); window?.focus() })
app.on('window-all-closed', () => app.quit())
app.on('before-quit', event => {
  live.dispose()
  accounts?.dispose()
  if (!quitting && store) {
    event.preventDefault()
    quitting = true
    void Promise.all([store.flush(), accounts?.flush()]).catch(() => console.error('本地数据保存失败，请检查数据目录权限')).finally(() => app.quit())
  }
})
