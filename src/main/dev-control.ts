import { app, BrowserWindow, safeStorage } from 'electron'
import { createServer } from 'node:net'

/** 只在本项目开发进程中启用的本机命名管道；无额外 TCP 监听端口。 */
export async function startDevControl(): Promise<void> {
  if (app.isPackaged) return
  const pipe = process.env.PEEK_CONTROL_PIPE, token = process.env.PEEK_CONTROL_TOKEN, runId = process.env.PEEK_RUN_ID
  if (!pipe || !token || !runId || !process.env.PEEK_USER_DATA) return
  if (!pipe.startsWith('\\\\.\\pipe\\peek-main-')) throw new Error('无效的开发控制通道')
  const server = createServer(socket => {
    let buffer = ''
    socket.setEncoding('utf8')
    socket.on('error', () => {})
    socket.on('data', data => {
      buffer += data
      if (buffer.length > 8192) { socket.destroy(); return }
      if (!buffer.includes('\n')) return
      try {
        const message = JSON.parse(buffer.split('\n')[0])
        if (message.token !== token) throw new Error('控制身份不匹配')
        if (message.command === 'identity') socket.end(JSON.stringify({ ok: true, pid: process.pid, runId }) + '\n')
        else if (message.command === 'status') {
          const window = BrowserWindow.getAllWindows()[0]
          void window.webContents.executeJavaScript(`JSON.stringify({title: document.title, bridge: typeof window.peek, lookupRoom: typeof window.peek?.lookupRoom, checkRoomStatus: typeof window.peek?.checkRoomStatus, copyRoomAddress: typeof window.peek?.copyRoomAddress, node: typeof window.require, url: location.href, sidebar: [...document.querySelectorAll('[data-sidebar-room]')].map(item => ({id: item.getAttribute('data-sidebar-room'), name: item.querySelector('.room-list-name')?.textContent, state: item.querySelector('.sidebar-live-status')?.getAttribute('aria-label')})), refresh: (() => { const button = document.querySelector('[aria-label="刷新直播间"]'); return button ? {disabled: button.disabled, busy: button.getAttribute('aria-busy')} : null })(), videos: [...document.querySelectorAll('video')].map(video => ({id: video.closest('[data-room-id]')?.getAttribute('data-room-id'), paused: video.paused, hasSource: video.hasAttribute('src') || !!video.srcObject}))})`).then(value => socket.end(JSON.stringify({ ok: true, runId, pid: process.pid, page: JSON.parse(value) }) + '\n')).catch(() => socket.end('{"ok":false,"error":"page not ready"}\n'))
        }
        else if (message.command === 'account-health') {
          const secureStorage = safeStorage.isEncryptionAvailable() && (process.platform !== 'linux' || safeStorage.getSelectedStorageBackend() !== 'basic_text')
          let encryptionRoundtrip = false
          if (secureStorage) encryptionRoundtrip = safeStorage.decryptString(safeStorage.encryptString('peek-storage-health-check')) === 'peek-storage-health-check'
          const current = BrowserWindow.getAllWindows()[0]
          // 只读健康检查，不申请二维码、不导出账号身份/凭据，不改变播放。
          void current.webContents.executeJavaScript(`(async () => { const api = window.peek?.accounts; if (!api) return {bridge: false}; const result = await api.list(); return {bridge: true, listReadable: result.ok, count: result.ok ? result.data.accounts.length : null, secureStorage: result.ok ? result.data.secureStorage : null}; })()`).then(value => socket.end(JSON.stringify({ ok: true, runId, secureStorage, encryptionRoundtrip, accounts: value }) + '\n')).catch(() => socket.end('{"ok":false,"error":"account health unavailable"}\n'))
        }
        else if (message.command === 'stop') { socket.end('{"ok":true}\n'); setTimeout(() => app.quit(), 30) }
        else throw new Error('未知控制命令')
      } catch (error) { socket.end(JSON.stringify({ ok: false, error: (error as Error).message }) + '\n') }
    })
  })
  await new Promise<void>((resolve, reject) => { server.once('error', reject); server.listen(pipe, resolve) })
  app.once('will-quit', () => server.close())
}
