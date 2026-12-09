import { app, BrowserWindow, clipboard, ipcMain, net, protocol, screen, session, shell } from 'electron'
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
import { roomEntryRequestSchema } from '../shared/room-entry'
import { RoomEntryService } from './room-entry/service'
import { BilibiliRoomEntryProvider } from './room-entry/provider'
import { danmakuHistorySchema, danmakuReadSchema, danmakuSubscriptionSchema } from '../shared/danmaku'
import { BilibiliGuestDanmakuProvider } from './danmaku/provider'
import { DanmakuService } from './danmaku/service'
import { danmakuSendSchema } from '../shared/danmaku-send'
import { FileDanmakuHistoryStore } from './danmaku/history-store'
import { WindowStateStore, visibleWindowBounds } from './window-state'
import { AudienceService } from './audience'
import { EmoteImageService } from './danmaku/emote-images'
import { readUpdateConfiguration } from './updates/config'
import { createUpdateEngine } from './updates/engine'
import { UpdateService } from './updates/service'
import { AUTHOR_BILIBILI_URL } from '../shared/author'

protocol.registerSchemesAsPrivileged([
  { scheme: 'peek', privileges: { standard: true, secure: true, supportFetchAPI: true } },
  { scheme: 'bili-media', privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true, stream: true } },
  { scheme: 'bili-emote', privileges: { standard: true, secure: true } }
])
app.setName('Bili Stream Peek')
if (process.env.PEEK_USER_DATA) app.setPath('userData', resolve(process.env.PEEK_USER_DATA))
const single = app.requestSingleInstanceLock()
if (!single) app.quit()

let window: BrowserWindow | null = null
let store: WorkspaceStore
let windowState: WindowStateStore
let accounts: AccountService
let roomEntry: RoomEntryService
const live = new LiveService()
const audience = new AudienceService()
const emoteImages = new EmoteImageService()
let danmaku: DanmakuService
let updates: UpdateService
const devURL = !app.isPackaged ? process.env.ELECTRON_RENDERER_URL : undefined
const csp = "default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: bili-emote:; font-src 'self'; connect-src 'self' bili-media:; media-src blob: bili-media:; worker-src 'self' blob:; object-src 'none'; base-uri 'none'; form-action 'none'; frame-src 'none'"

let quitting = false
let quitReady = false
function saveWindowState(): Promise<void> {
  if (!window || window.isDestroyed() || window.isMinimized() || !windowState) return Promise.resolve()
  return windowState.save({ version: 1, bounds: window.getNormalBounds(), maximized: window.isMaximized() })
}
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
    const allowed = ['peek:', 'bili-media:', 'bili-emote:', 'blob:', 'devtools:'].includes(url.protocol) ||
      (!!devURL && (url.origin === new URL(devURL).origin || (url.protocol === 'ws:' && url.host === new URL(devURL).host)))
    callback({ cancel: !allowed })
  })
  privateSession.protocol.handle('bili-media', request => live.handle(request))
  privateSession.protocol.handle('bili-emote', request => emoteImages.handle(request))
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
  const savedWindow = await windowState.load()
  const bounds = savedWindow ? visibleWindowBounds(savedWindow.bounds, screen.getAllDisplays().map(display => display.workArea)) : {}
  window = new BrowserWindow({
    title: 'Bili Stream Peek', width: 1380, height: 900, ...bounds, minWidth: 900, minHeight: 620,
    frame: false, transparent: true, hasShadow: false, roundedCorners: true, show: false,
    backgroundColor: '#00000000',
    webPreferences: { preload: join(__dirname, '../preload/index.cjs'), partition: 'peek-isolated', sandbox: true, contextIsolation: true, nodeIntegration: false, webSecurity: true, devTools: !app.isPackaged }
  })
  if (savedWindow?.maximized) window.maximize()
  const recordWindowState = () => {
    if (!quitting) void saveWindowState().catch(() => console.error('窗口状态保存失败，请检查用户数据目录权限'))
  }
  window.on('resized', recordWindowState); window.on('moved', recordWindowState)
  window.on('maximize', recordWindowState); window.on('unmaximize', recordWindowState)
  window.on('close', event => { if (quitting && !quitReady) event.preventDefault(); else recordWindowState() })
  window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
  window.webContents.on('will-navigate', (event, url) => { if (!isAppURL(url)) event.preventDefault() })
  window.webContents.on('will-attach-webview', event => event.preventDefault())
  window.webContents.on('did-start-navigation', (_event, _url, _inPlace, mainFrame) => { if (mainFrame) { audience.clear(); danmaku.clear(); roomEntry?.clear() } })
  window.on('closed', () => { audience.clear(); danmaku.clear(); roomEntry?.clear(); live.dispose(); window = null })
  window.once('ready-to-show', () => {
    if (process.env.PEEK_RUN_ID) window?.showInactive()
    else window?.show()
  })
  if (devURL) await window.loadURL(devURL)
  else await window.loadURL('peek://app/index.html')
}

if (single) app.whenReady().then(async () => {
  store = new WorkspaceStore(join(app.getPath('userData'), 'workspace.json'))
  windowState = new WindowStateStore(join(app.getPath('userData'), 'window-state.json'))
  accounts = createAccountService(app.getPath('userData'))
  roomEntry = new RoomEntryService(accounts, new BilibiliRoomEntryProvider())
  danmaku = new DanmakuService(new BilibiliGuestDanmakuProvider(), Date.now, roomEntry, new FileDanmakuHistoryStore(join(app.getPath('userData'), 'danmaku-history')))
  const updateConfiguration = await readUpdateConfiguration(process.resourcesPath)
  // 独立内存 Session 使用系统代理配置，不接入浏览器/账号 Cookie 或持久缓存。
  const updateNetwork = session.fromPartition('bili-updates', { cache: false })
  const updateRequest: typeof fetch = (input, init) => updateNetwork.fetch(String(input), { ...init, bypassCustomProtocolHandlers: true })
  updates = new UpdateService({
    version: app.getVersion(), platform: process.platform, arch: process.arch,
    packaged: app.isPackaged, installed: updateConfiguration.installed, publicKey: updateConfiguration.publicKey,
    request: updateRequest,
    engine: () => createUpdateEngine(updateRequest),
    prepareInstall: async () => { await Promise.all([store.flush(), accounts.flush(), danmaku.flush()]) },
    quit: () => app.quit(),
    onChange: state => { if (window && !window.isDestroyed()) window.webContents.send('updates:changed', state) },
    now: Date.now
  })
  const accountHandle = (channel: string, operation: (value: unknown) => Promise<unknown>) => ipcMain.handle(channel, (event, value: unknown) => {
    verifySender(event)
    return accountResult(() => operation(value))
  })
  accountHandle('accounts:list', () => accounts.list())
  accountHandle('accounts:login-start', () => accounts.startLogin())
  accountHandle('accounts:login-poll', id => accounts.pollLogin(loginIdSchema.parse(id)))
  accountHandle('accounts:login-cancel', id => accounts.cancelLogin(loginIdSchema.parse(id)))
  accountHandle('accounts:select', id => accounts.select(accountIdSchema.parse(id)))
  accountHandle('accounts:remove', async value => { const id = accountIdSchema.parse(value); const result = await accounts.remove(id); roomEntry.leaveAccount(id); return result })
  accountHandle('accounts:validate', id => accounts.validate(accountIdSchema.parse(id)))
  accountHandle('accounts:auto-enter-default', value => accounts.setAutoEnterDefault(z.boolean().parse(value)))
  accountHandle('room-entry:list', async () => roomEntry.list())
  accountHandle('room-entry:enter', value => { const { roomId, accountId } = roomEntryRequestSchema.parse(value); return roomEntry.enter(roomId, accountId) })
  accountHandle('room-entry:leave', async value => roomEntry.leave(roomIdSchema.parse(value)))
  accountHandle('danmaku:send', value => roomEntry.send(danmakuSendSchema.parse(value)))
  const danmakuHandle = (channel: string, operation: (value: unknown) => unknown) => ipcMain.handle(channel, async (event, value: unknown) => {
    verifySender(event)
    try { return { ok: true, data: await operation(value) } } catch { return { ok: false, error: '弹幕操作失败，请重试；本地历史读取失败时原文件保留、不会覆盖' } }
  })
  danmakuHandle('danmaku:start', async value => { const roomId = roomIdSchema.parse(value); await danmaku.prepare(roomId); return danmaku.start(roomId) })
  danmakuHandle('danmaku:read', value => { const { subscription, after } = danmakuReadSchema.parse(value); return danmaku.read(subscription, after) })
  danmakuHandle('danmaku:stop', value => danmaku.stop(danmakuSubscriptionSchema.parse(value)))
  danmakuHandle('danmaku:history', async value => { const { roomId, before } = danmakuHistorySchema.parse(value); await danmaku.prepare(roomId); return danmaku.history(roomId, before) })
  ipcMain.handle('workspace:load', event => { verifySender(event); return result(() => store.load()) })
  ipcMain.handle('workspace:save', (event, value: unknown) => { verifySender(event); return result(async () => {
    const workspace = workspaceSchema.parse(value)
    danmaku.retain(workspace.rooms.filter(room => !room.cardClosed && room.danmakuEnabled && !workspace.paused?.[room.id]).map(room => room.id))
    roomEntry.retain(workspace.rooms.filter(room => !room.cardClosed).map(room => room.id))
    await store.save(workspace)
    return null
  }) })
  ipcMain.handle('room:lookup', (event, value: unknown) => {
    verifySender(event)
    return result(async () => live.lookup(roomInputSchema.parse(value)))
  })
  ipcMain.handle('room:status', (event, value: unknown) => {
    verifySender(event)
    return result(async () => live.checkStatus(roomIdSchema.parse(value)))
  })
  ipcMain.handle('audience:list', (event, value: unknown) => {
    verifySender(event)
    return result(async () => audience.list(roomIdSchema.parse(value)))
  })
  const updaterHandle = (channel: string, operation: () => unknown) => ipcMain.handle(channel, (event) => { verifySender(event); return result(async () => operation()) })
  updaterHandle('updates:status', () => updates.status())
  updaterHandle('updates:check', () => updates.check())
  updaterHandle('updates:download', () => updates.download())
  updaterHandle('updates:cancel', () => updates.cancel())
  updaterHandle('updates:install', () => updates.install())
  ipcMain.handle('about:open-author-bilibili', event => {
    verifySender(event)
    return result(async () => {
      try { await shell.openExternal(AUTHOR_BILIBILI_URL) }
      catch { throw new Error('无法打开作者 B 站主页，请稍后重试') }
      return null
    })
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
  updates.start()
  await startDevControl()
}).catch(error => { console.error('应用启动失败：', error); app.quit() })
app.on('second-instance', () => { window?.restore(); window?.focus() })
app.on('window-all-closed', () => app.quit())
app.on('before-quit', event => {
  if (quitReady) return
  if (store) event.preventDefault() // 保存中收到第二次退出请求也不能提前结束进程。
  if (quitting) return
  quitting = true
  const finalWindow = saveWindowState()
  live.dispose()
  audience.dispose()
  emoteImages.dispose()
  danmaku?.dispose()
  roomEntry?.dispose()
  accounts?.dispose()
  updates?.dispose()
  void Promise.allSettled([store?.flush(), accounts?.flush(), danmaku?.flush(), finalWindow.then(() => windowState?.flush())]).then(results => {
    if (results.some(result => result.status === 'rejected')) console.error('本地数据保存失败，请检查数据目录权限')
  }).finally(() => { quitReady = true; app.quit() })
})
