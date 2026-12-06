import { randomUUID } from 'node:crypto'
import { roomIdSchema, qualityQnSchema, type Quality, type QualityLevel, type StreamInfo } from '../shared/contracts'
import { availableQualityLevels, preferredQualityQn, qualityRequestQn } from '../shared/quality'
import { parseRoomInput, type RoomInput, type RoomLookup } from '../shared/room-input'
import { parseLiveState, type LiveState, type RoomLiveStatus } from '../shared/live-status'
import { publicRoomAddress, publicSpaceAddress, roomAddressRequestSchema, type RoomAddressKind } from '../shared/room-address'

export class RoomPlaybackError extends Error {
  constructor(message: string, readonly liveState: LiveState) { super(message) }
}

const API_HOST = 'api.live.bilibili.com'
const PLAY_PATH = '/xlive/web-room/v2/index/getRoomPlayInfo'
const INFO_PATH = '/room/v1/Room/get_info'
const ANCHOR_PATH = '/live_user/v1/Master/info'
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/142.0.0.0 Safari/537.36'
const HEADERS = { 'User-Agent': UA, Referer: 'https://live.bilibili.com/', Origin: 'https://live.bilibili.com' }

export function isMediaURL(value: string): boolean {
  try {
    const u = new URL(value)
    return u.protocol === 'https:' && !u.username && !u.password && (!u.port || u.port === '443') &&
      ['bilivideo.com', 'bilivideo.cn'].some(domain => u.hostname.endsWith(`.${domain}`))
  } catch { return false }
}

async function getJSON(path: string, params: Record<string, string>, signal?: AbortSignal): Promise<any> {
  if (![PLAY_PATH, INFO_PATH, ANCHOR_PATH].includes(path)) throw new Error('接口不在允许范围内')
  const url = new URL(path, `https://${API_HOST}`)
  url.search = new URLSearchParams(params).toString()
  const response = await fetch(url, { headers: HEADERS, redirect: 'error', credentials: 'omit', signal: AbortSignal.any([AbortSignal.timeout(path === PLAY_PATH ? 15000 : 5000), ...(signal ? [signal] : [])]) })
  if (!response.ok) throw new Error(response.status === 403 ? '平台暂时拒绝取流（403），请稍后重试' : `取流请求失败（HTTP ${response.status}）`)
  const result = await response.json() as { code: number; data?: unknown; message?: string }
  if (result.code !== 0 || !result.data) throw new Error(`平台接口未返回可用结果（${result.code}）`)
  return result.data
}

async function roomMetadata(roomId: string, signal: AbortSignal, knownAnchor?: string): Promise<{ title?: string; anchor?: string; liveState?: LiveState }> {
  let title: string | undefined, anchor = knownAnchor, liveState: LiveState = 'unknown'
  try {
    const info = await getJSON(INFO_PATH, { room_id: roomId }, signal)
    liveState = parseLiveState(info.live_status)
    if (typeof info.title === 'string' && info.title.trim()) title = info.title.trim().slice(0, 512)
    if (!anchor && info.uid != null) {
      const user = await getJSON(ANCHOR_PATH, { uid: String(info.uid) }, signal)
      if (typeof user.info?.uname === 'string') anchor = user.info.uname.trim().slice(0, 256) || undefined
    }
  } catch { /* 名称查询失败不阻止添加或播放，不回退到网页。 */ }
  return { ...(title ? { title } : {}), ...(anchor ? { anchor } : {}), ...(liveState !== 'unknown' ? { liveState } : {}) }
}

export function chooseStream(data: any): { urls: string[]; qn: number; label: string; qualities: QualityLevel[] } {
  const liveState = parseLiveState(data.live_status)
  if (data.is_locked || data.encrypted) throw new RoomPlaybackError('此直播间受限，无法匿名预览', liveState)
  if (data.live_status !== 1) throw new RoomPlaybackError(data.live_status === 2 ? '该直播间正在轮播，暂不支持' : '主播暂未开播', liveState)
  const playurl = data.playurl_info?.playurl
  for (const stream of playurl?.stream ?? []) {
    if (stream.protocol_name !== 'http_stream') continue
    for (const format of stream.format ?? []) {
      if (format.format_name !== 'flv') continue
      for (const codec of format.codec ?? []) {
        if (codec.codec_name !== 'avc' || typeof codec.base_url !== 'string') continue
        const urls: string[] = (codec.url_info ?? [])
          .map((entry: any) => `${entry.host}${codec.base_url}${entry.extra}`)
          .filter(isMediaURL)
        if (!urls.length) continue
        const current = qualityQnSchema.safeParse(Number(codec.current_qn))
        if (!current.success) continue
        const qn = current.data
        const qualities = availableQualityLevels(qn, codec.accept_qn, playurl.g_qn_desc)
        const label = qualities.find(level => level.qn === qn)!.label
        return { urls: [...new Set(urls)], qn, label, qualities }
      }
    }
  }
  throw new RoomPlaybackError('未找到可用的 AVC / FLV 流；暂不支持此房间的媒体格式', 'live')
}

interface StreamSession { urls: string[]; controllers: Set<AbortController>; created: number }
export class LiveService {
  private streams = new Map<string, StreamSession>()
  private pending = new Set<AbortController>()

  async lookup(input: RoomInput): Promise<RoomLookup> {
    const parsed = parseRoomInput(input)
    // 普通房间号也获取公开名称；与开播状态无关，不为此拉取媒体。
    if (this.pending.size >= 8) throw new Error('正在查询的请求过多，请稍后重试')
    const controller = new AbortController()
    this.pending.add(controller)
    try {
      if (parsed.kind === 'room') return { roomId: parsed.id, ...await roomMetadata(parsed.id, controller.signal) }
      const user = await getJSON(ANCHOR_PATH, { uid: parsed.id }, controller.signal)
      const rawRoom = user.room_id
      if (rawRoom === 0 || rawRoom === '0' || rawRoom == null) throw new Error('该用户尚未开通直播间')
      if ((typeof rawRoom === 'number' && !Number.isSafeInteger(rawRoom)) || !['number', 'string'].includes(typeof rawRoom)) throw new Error('平台返回的直播间 ID 无效')
      const room = roomIdSchema.safeParse(String(rawRoom))
      if (!room.success) throw new Error('平台返回的直播间 ID 无效')
      const anchor = typeof user.info?.uname === 'string' ? user.info.uname.trim().slice(0, 256) : undefined
      return { roomId: room.data, uid: parsed.id, ...await roomMetadata(room.data, controller.signal, anchor) }
    } finally { this.pending.delete(controller) }
  }
  async checkStatus(roomId: string): Promise<RoomLiveStatus> {
    roomIdSchema.parse(roomId)
    if (this.pending.size >= 8) throw new Error('正在查询的请求过多，请稍后重试')
    const controller = new AbortController(), checkedAt = Date.now()
    this.pending.add(controller)
    try {
      const data = await getJSON(INFO_PATH, { room_id: roomId }, controller.signal)
      const state = parseLiveState(data.live_status)
      if (state === 'unknown') throw new Error('平台未返回有效开播状态')
      return { state, checkedAt }
    } finally { this.pending.delete(controller) }
  }
  async roomAddress(roomId: string, kind: RoomAddressKind): Promise<string> {
    roomAddressRequestSchema.parse({ roomId, kind })
    if (kind === 'room') return publicRoomAddress(roomId)
    if (this.pending.size >= 8) throw new Error('正在查询的请求过多，请稍后重试')
    const controller = new AbortController()
    this.pending.add(controller)
    try {
      const data = await getJSON(INFO_PATH, { room_id: roomId }, controller.signal)
      return publicSpaceAddress(data.uid)
    } finally { this.pending.delete(controller) }
  }
  async resolve(roomId: string, quality: Quality): Promise<StreamInfo> {
    roomIdSchema.parse(roomId)
    if (this.streams.size + this.pending.size >= 48) throw new Error('播放请求过多，请先暂停部分窗口')
    const controller = new AbortController()
    this.pending.add(controller)
    try {
      const request = (qn: number) => getJSON(PLAY_PATH, {
        room_id: roomId, no_playurl: '0', mask: '1', qn: String(qn),
        platform: 'web', protocol: '0', format: '0', codec: '0', special_scenario: '2'
      }, controller.signal)
      let data = await request(qualityRequestQn(quality))
      let selected = chooseStream(data)
      if (typeof quality !== 'number') {
        const preferred = preferredQualityQn(quality, selected.qualities)
        if (preferred !== undefined && preferred !== selected.qn) {
          data = await request(preferred)
          selected = chooseStream(data)
        }
      }
      const realId = String(data.room_id || roomId)
      const metadata = await roomMetadata(realId, controller.signal)
      const title = metadata.title || '', anchor = metadata.anchor || ''
      if (controller.signal.aborted) throw new Error('请求已取消')
      const token = randomUUID()
      this.streams.set(token, { urls: selected.urls, controllers: new Set(), created: Date.now() })
      return { token, url: `bili-media://stream/${token}`, roomId: realId, title, anchor, quality: selected.label, currentQn: selected.qn, availableQualities: selected.qualities }
    } finally { this.pending.delete(controller) }
  }

  async handle(request: Request): Promise<Response> {
    const u = new URL(request.url)
    const token = u.pathname.slice(1)
    const stream = this.streams.get(token)
    if (u.hostname !== 'stream' || !stream || request.method !== 'GET') return new Response('Not found', { status: 404 })
    const controller = new AbortController()
    stream.controllers.add(controller)
    const abort = () => controller.abort()
    request.signal.addEventListener('abort', abort, { once: true })
    const headerTimeout = setTimeout(abort, 15000)
    const cleanup = () => {
      clearTimeout(headerTimeout)
      stream.controllers.delete(controller)
      request.signal.removeEventListener('abort', abort)
    }
    try {
      for (const initial of stream.urls) {
        try {
          let url = initial
          let response: Response | undefined
          for (let redirect = 0; redirect <= 3; redirect++) {
            if (!isMediaURL(url)) throw new Error('不受信任的媒体节点')
            const headers = { ...HEADERS, ...(request.headers.get('Range') ? { Range: request.headers.get('Range')! } : {}) }
            response = await fetch(url, { headers, credentials: 'omit', redirect: 'manual', signal: controller.signal })
            if (response.status >= 300 && response.status < 400) {
              const location = response.headers.get('location')
              await response.body?.cancel()
              if (!location) throw new Error('无效的媒体重定向')
              url = new URL(location, url).href
            } else break
          }
          if (!response?.ok || !response.body) { await response?.body?.cancel(); continue }
          clearTimeout(headerTimeout)
          const reader = response.body.getReader()
          const body = new ReadableStream<Uint8Array>({
            async pull(destination) {
              try {
                const chunk = await reader.read()
                if (chunk.done) { cleanup(); destination.close() }
                else destination.enqueue(chunk.value)
              } catch (error) { cleanup(); destination.error(error) }
            },
            async cancel() {
              cleanup()
              controller.abort()
              await reader.cancel().catch(() => {})
            }
          })
          return new Response(body, {
            status: response.status,
            headers: { 'Content-Type': 'video/x-flv', 'Cache-Control': 'no-store', 'Access-Control-Allow-Origin': '*', ...(response.headers.get('Content-Range') ? { 'Content-Range': response.headers.get('Content-Range')! } : {}) }
          })
        } catch { if (controller.signal.aborted) break }
      }
      cleanup()
      return new Response('媒体暂时不可用，请重试', { status: 502 })
    } catch {
      cleanup()
      return new Response('媒体请求失败', { status: 502 })
    }
  }

  release(token: string): void {
    const session = this.streams.get(token)
    session?.controllers.forEach(controller => controller.abort())
    this.streams.delete(token)
  }
  dispose(): void {
    this.pending.forEach(controller => controller.abort())
    this.streams.forEach((_, token) => this.release(token))
  }
}
