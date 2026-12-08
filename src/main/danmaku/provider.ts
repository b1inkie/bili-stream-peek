import { roomIdSchema } from '../../shared/contracts'
import { roomPacket, roomSocketURL, signRoomQuery } from '../room-entry/protocol'
import type { RoomSocket, RoomSocketFactory } from '../room-entry/provider'
import { readDanmakuPackets } from './protocol'
import type { DanmakuContent } from '../../shared/danmaku'

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/142.0.0.0 Safari/537.36'
const BASE_HEADERS = { 'User-Agent': UA, Referer: 'https://live.bilibili.com/', Origin: 'https://live.bilibili.com' }
const INIT = 'https://api.live.bilibili.com/room/v1/Room/room_init'
const DEVICE = 'https://api.bilibili.com/x/frontend/finger/spi'
const NAV = 'https://api.bilibili.com/x/web-interface/nav'
const DANMU = 'https://api.live.bilibili.com/xlive/web-room/v1/index/getDanmuInfo'
export interface GuestDanmakuConnection { close(): void }
export interface GuestDanmakuProvider {
  connect(roomId: string, signal: AbortSignal, messages: (items: DanmakuContent[]) => void, disconnected: () => void): Promise<GuestDanmakuConnection>
}
const sockets: RoomSocketFactory = (url, headers) => new (WebSocket as unknown as { new(url: string, init: { headers: Record<string, string> }): WebSocket })(url, { headers })
/** 独立游客适配器：不接收Credentials，不访问账号模块，不请求roomEntryAction。 */
export class BilibiliGuestDanmakuProvider implements GuestDanmakuProvider {
  constructor(private request: typeof fetch = fetch, private socket: RoomSocketFactory = sockets) {}
  private async json(base: string, query: string, signal: AbortSignal, device = ''): Promise<any> {
    if (![INIT, DEVICE, NAV, DANMU].includes(base) || (device && !/^buvid3=[a-zA-Z0-9_-]{10,128}$/.test(device))) throw new Error('游客弹幕请求无效')
    try {
      const response = await this.request(base + (query ? `?${query}` : ''), {
        method: 'GET', credentials: 'omit', redirect: 'error',
        headers: { ...BASE_HEADERS, ...(device ? { Cookie: device } : {}) }, signal: AbortSignal.any([signal, AbortSignal.timeout(12000)])
      })
      if (!response.ok) { await response.body?.cancel(); throw new Error('rejected') }
      const value = await response.json() as any
      // 匿名nav即使code=-101仍会返回WBI键；不以此尝试登录或借用已有Cookie。
      if (value.code !== 0 && !(base === NAV && value.code === -101 && value.data?.wbi_img)) throw new Error('rejected')
      return value.data
    } catch { throw new Error(signal.aborted ? '游客弹幕连接已取消' : '平台暂不允许游客弹幕或网络不可用，请稍后重试') }
  }
  async connect(roomId: string, signal: AbortSignal, messages: (items: DanmakuContent[]) => void, disconnected: () => void): Promise<GuestDanmakuConnection> {
    roomIdSchema.parse(roomId)
    const info = await this.json(INIT, new URLSearchParams({ id: roomId }).toString(), signal)
    const real = roomIdSchema.safeParse(String(info?.room_id))
    if (!real.success || info?.is_locked || info?.encrypted || info?.live_status !== 1) throw new Error('该直播间暂时没有可接收的游客弹幕')
    const device = await this.json(DEVICE, '', signal), buvid = device?.b_3
    if (typeof buvid !== 'string' || !/^[a-zA-Z0-9_-]{10,128}$/.test(buvid)) throw new Error('游客弹幕设备标识获取失败')
    const nav = await this.json(NAV, '', signal)
    let query: string
    try { query = signRoomQuery({ id: real.data, type: '0' }, nav?.wbi_img?.img_url, nav?.wbi_img?.sub_url) }
    catch { throw new Error('游客弹幕签名获取失败，请稍后重试') }
    const cookie = `buvid3=${buvid}`
    const data = await this.json(DANMU, query, signal, cookie)
    if (typeof data?.token !== 'string' || !data.token || data.token.length > 8192) throw new Error('游客弹幕连接参数无效')
    const urls = [...new Set<string>((Array.isArray(data.host_list) ? data.host_list : []).map((host: any) => roomSocketURL(host?.host, host?.wss_port)).filter((url: unknown): url is string => typeof url === 'string'))].slice(0, 3)
    for (const url of urls) {
      if (signal.aborted) break
      try { return await this.open(url, cookie, { uid: 0, roomid: Number(real.data), protover: 3, buvid, platform: 'web', type: 2, key: data.token }, signal, messages, disconnected) }
      catch { /* 仅尝试平台本次提供的最多三个白名单节点，不循环重连。 */ }
    }
    throw new Error(signal.aborted ? '游客弹幕连接已取消' : '游客弹幕认证失败，请稍后关闭再开启重试')
  }
  private open(url: string, cookie: string, payload: object, signal: AbortSignal, messages: (items: DanmakuContent[]) => void, disconnected: () => void): Promise<GuestDanmakuConnection> {
    return new Promise((resolve, reject) => {
      let ws: RoomSocket
      try { ws = this.socket(url, { ...BASE_HEADERS, Cookie: cookie }); ws.binaryType = 'arraybuffer' }
      catch { reject(new Error('游客弹幕连接创建失败')); return }
      let closed = false, authenticated = false, lastHeartbeat = Date.now()
      let heartbeat: ReturnType<typeof setInterval> | undefined
      const stop = (notify: boolean) => {
        if (closed) return
        closed = true; clearTimeout(timeout); clearInterval(heartbeat)
        signal.removeEventListener('abort', abort)
        ws.removeEventListener('open', opened); ws.removeEventListener('message', message); ws.removeEventListener('error', ended); ws.removeEventListener('close', ended)
        ws.addEventListener('error', () => {})
        try { ws.close() } catch { /* 连接已关闭，不打印含握手参数的异常。 */ }
        if (!authenticated) reject(new Error('游客弹幕认证失败'))
        else if (notify) disconnected()
      }
      const abort = () => stop(true), ended = () => stop(true)
      const opened = () => { try { ws.send(roomPacket(7, JSON.stringify(payload))) } catch { stop(true) } }
      const message = (event: MessageEvent) => {
        try {
          if (!(event.data instanceof ArrayBuffer) && !ArrayBuffer.isView(event.data)) { stop(true); return }
          const parsed = readDanmakuPackets(event.data)
          if (parsed.authenticated === false) { stop(true); return }
          if (parsed.heartbeat) lastHeartbeat = Date.now()
          if (parsed.authenticated === true && !authenticated) {
            const tick = () => {
              if (Date.now() - lastHeartbeat > 75000 || signal.aborted) { stop(true); return }
              try { ws.send(roomPacket(2, '[object Object]')) } catch { stop(true) }
            }
            tick(); if (closed) return
            clearTimeout(timeout); authenticated = true; heartbeat = setInterval(tick, 30000)
            resolve({ close: () => stop(false) })
          }
          if (authenticated && parsed.messages.length) messages(parsed.messages)
        } catch { stop(true) }
      }
      const timeout = setTimeout(() => stop(true), 12000)
      ws.addEventListener('open', opened); ws.addEventListener('message', message); ws.addEventListener('error', ended); ws.addEventListener('close', ended)
      signal.addEventListener('abort', abort, { once: true }); if (signal.aborted) stop(true)
    })
  }
}
