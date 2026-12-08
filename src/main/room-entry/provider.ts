import { AccountError, SessionExpiredError, cookieHeader, cookieValue, type Credentials } from '../accounts/model'
import { roomIdSchema } from '../../shared/contracts'
import { roomPacket, roomSocketURL, signRoomQuery } from './protocol'
import { readDanmakuPackets } from '../danmaku/protocol'
import type { DanmakuContent } from '../../shared/danmaku'
import { BilibiliDanmakuSender } from '../danmaku/sender'
import type { DanmakuSendLimit } from '../../shared/danmaku-send'

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/142.0.0.0 Safari/537.36'
const NAV = 'https://api.bilibili.com/x/web-interface/nav'
const DEVICE = 'https://api.bilibili.com/x/frontend/finger/spi'
const INIT = 'https://api.live.bilibili.com/room/v1/Room/room_init'
const DANMU = 'https://api.live.bilibili.com/xlive/web-room/v1/index/getDanmuInfo'
const ENTRY = 'https://api.live.bilibili.com/xlive/web-room/v1/index/roomEntryAction'
export interface RoomConnection { close(): void; send?(text: string): Promise<void>; danmakuLimit?: DanmakuSendLimit }
export interface RoomEntryProvider { enter(roomId: string, credentials: Credentials, signal: AbortSignal, disconnected: () => void, messages: (items: DanmakuContent[]) => void): Promise<RoomConnection> }
export type RoomSocket = Pick<WebSocket, 'binaryType' | 'readyState' | 'send' | 'close' | 'addEventListener' | 'removeEventListener'>
export type RoomSocketFactory = (url: string, headers: Record<string, string>) => RoomSocket
// Electron主进程的Node WebSocket支持WebSocketInit.headers；不接入renderer会话或浏览器Cookie。
const socketFactory: RoomSocketFactory = (url, headers) => new (WebSocket as unknown as { new(url: string, init: { headers: Record<string, string> }): WebSocket })(url, { headers })

export class BilibiliRoomEntryProvider implements RoomEntryProvider {
  constructor(private request: typeof fetch = fetch, private socket: RoomSocketFactory = socketFactory) {}
  private async json(base: string, query: string, signal: AbortSignal, auth = '', body?: URLSearchParams): Promise<any> {
    if (![NAV, DEVICE, INIT, DANMU, ENTRY].includes(base)) throw new AccountError('进房接口不在允许范围内')
    try {
      const response = await this.request(base + (query ? `?${query}` : ''), {
        method: body ? 'POST' : 'GET', body,
        headers: { 'User-Agent': UA, Referer: 'https://live.bilibili.com/', Origin: 'https://live.bilibili.com', ...(auth ? { Cookie: auth } : {}) },
        credentials: 'omit', redirect: 'error', signal: AbortSignal.any([signal, AbortSignal.timeout(12000)])
      })
      if (!response.ok) { await response.body?.cancel(); throw new AccountError('进房请求被平台拒绝，请稍后重试') }
      const result = await response.json() as any
      if (result.code === -101 || result.code === -111) throw new SessionExpiredError('账号登录已失效，请重新扫码')
      if (result.code !== 0) throw new AccountError('平台未接受进房请求，请稍后重试')
      return result.data
    } catch (error) {
      if (error instanceof AccountError) throw error
      throw new AccountError(signal.aborted ? '进房操作已取消' : '无法连接进房服务，请检查网络后重试')
    }
  }
  async enter(roomId: string, credentials: Credentials, signal: AbortSignal, disconnected: () => void, messages: (items: DanmakuContent[]) => void = () => {}): Promise<RoomConnection> {
    roomIdSchema.parse(roomId)
    const auth = cookieHeader(credentials), uid = cookieValue(credentials, 'DedeUserID'), csrf = cookieValue(credentials, 'bili_jct')
    if (!auth || !csrf || !Number.isSafeInteger(Number(uid)) || Number(uid) <= 0) throw new AccountError('账号身份无效，请重新扫码')
    const info = await this.json(INIT, new URLSearchParams({ id: roomId }).toString(), signal)
    const realId = roomIdSchema.safeParse(String(info?.room_id))
    if (!realId.success || info?.is_locked || info?.encrypted) throw new AccountError('该直播间暂时无法进入')
    const device = await this.json(DEVICE, '', signal)
    const buvid = device?.b_3
    if (typeof buvid !== 'string' || !/^[a-zA-Z0-9_-]{10,128}$/.test(buvid)) throw new AccountError('平台未提供有效连接标识，请稍后重试')
    const cookie = `${auth}; buvid3=${buvid}`
    const nav = await this.json(NAV, '', signal, auth)
    if (nav?.isLogin !== true || String(nav.mid) !== uid) throw new SessionExpiredError('账号登录已失效，请重新扫码')
    const query = signRoomQuery({ id: realId.data, type: '0' }, nav?.wbi_img?.img_url, nav?.wbi_img?.sub_url)
    const data = await this.json(DANMU, query, signal, cookie)
    if (typeof data?.token !== 'string' || !data.token || data.token.length > 8192) throw new AccountError('平台未提供有效进房认证')
    const urls: string[] = [...new Set<string>((Array.isArray(data.host_list) ? data.host_list : []).map((host: any) => roomSocketURL(host?.host, host?.wss_port)).filter((value: unknown): value is string => typeof value === 'string'))].slice(0, 3)
    if (!urls.length) throw new AccountError('平台未提供受信任的进房连接')
    let connection: RoomConnection | undefined
    for (const url of urls) {
      if (signal.aborted) throw new AccountError('进房操作已取消')
      try {
        connection = await this.connect(url, cookie, { uid: Number(uid), roomid: Number(realId.data), protover: 3, buvid, platform: 'web', type: 2, key: data.token }, signal, disconnected, messages)
        break
      } catch { if (signal.aborted) throw new AccountError('进房操作已取消') }
    }
    if (!connection) throw new AccountError('进房认证连接失败，请稍后重试')
    try {
      await this.json(ENTRY, '', signal, cookie, new URLSearchParams({ room_id: realId.data, platform: 'pc', csrf_token: csrf, csrf, visit_id: '' }))
      if (signal.aborted) throw new AccountError('进房操作已取消')
      const sender = new BilibiliDanmakuSender(this.request)
      const danmakuLimit = await sender.getLimit(realId.data, credentials, signal)
      if (signal.aborted) throw new AccountError('进房操作已取消')
      let closed = false
      return { danmakuLimit, close: () => { closed = true; connection!.close() }, send: text => {
        if (closed || signal.aborted) return Promise.reject(new AccountError('直播间会话已结束，未发送'))
        return sender.send(realId.data, text, credentials, signal, danmakuLimit.maxLength)
      } }
    } catch (error) { connection.close(); throw error }
  }
  private connect(url: string, cookie: string, payload: object, signal: AbortSignal, disconnected: () => void, messages: (items: DanmakuContent[]) => void): Promise<RoomConnection> {
    return new Promise((resolve, reject) => {
      let ws: RoomSocket
      try { ws = this.socket(url, { Cookie: cookie, Origin: 'https://live.bilibili.com', 'User-Agent': UA }); ws.binaryType = 'arraybuffer' }
      catch { reject(new AccountError('进房连接创建失败')); return }
      let settled = false, closed = false, lastHeartbeat = Date.now()
      let heartbeat: ReturnType<typeof setInterval> | undefined
      const stop = (notify: boolean) => {
        if (closed) return
        closed = true; clearTimeout(timeout); clearInterval(heartbeat)
        signal.removeEventListener('abort', abort)
        ws.removeEventListener('open', opened); ws.removeEventListener('message', message); ws.removeEventListener('close', ended); ws.removeEventListener('error', ended)
        // 保留无输出的error处理，连接中取消也不把含握手信息的异常落入全局日志。
        ws.addEventListener('error', () => {})
        try { ws.close() } catch { /* 连接已关闭 */ }
        if (!settled) { settled = true; reject(new AccountError('进房认证失败或连接已关闭')) }
        else if (notify) disconnected()
      }
      const abort = () => stop(true)
      const ended = () => stop(true)
      const opened = () => { try { ws.send(roomPacket(7, JSON.stringify(payload))) } catch { stop(true) } }
      const message = (event: MessageEvent) => {
        try {
          if (!(event.data instanceof ArrayBuffer) && !ArrayBuffer.isView(event.data)) { stop(true); return }
          const packet = readDanmakuPackets(event.data)
          if (packet.authenticated === false) { stop(true); return }
          if (packet.heartbeat) lastHeartbeat = Date.now()
          if (packet.authenticated === true && !settled) {
            clearTimeout(timeout)
            const tick = () => {
              if (Date.now() - lastHeartbeat > 75000 || signal.aborted) { stop(true); return }
              try { ws.send(roomPacket(2, '[object Object]')) } catch { stop(true) }
            }
            tick()
            if (closed) return
            heartbeat = setInterval(tick, 30000)
            settled = true; resolve({ close: () => stop(false) })
          }
          if (settled && !closed && packet.messages.length) messages(packet.messages)
        } catch { stop(true) }
      }
      const timeout = setTimeout(() => stop(true), 12000)
      ws.addEventListener('open', opened); ws.addEventListener('message', message); ws.addEventListener('close', ended); ws.addEventListener('error', ended)
      signal.addEventListener('abort', abort, { once: true })
      if (signal.aborted) stop(true)
    })
  }
}
