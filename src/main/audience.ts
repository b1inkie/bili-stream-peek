import { AUDIENCE_LIMIT, type AudienceMember, type AudienceSnapshot } from '../shared/audience'
import { roomIdSchema } from '../shared/contracts'

const INIT = 'https://api.live.bilibili.com/room/v1/Room/room_init'
const RANK = 'https://api.live.bilibili.com/xlive/general-interface/v1/rank/queryContributionRank'
const HEADERS = { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/142.0.0.0 Safari/537.36', Referer: 'https://live.bilibili.com/', Origin: 'https://live.bilibili.com' }
const text = (value: unknown, max = 100): string => typeof value === 'string' ? Array.from(value.replace(/[\x00-\x1f\x7f\u202a-\u202e\u2066-\u2069]/g, '').trim()).slice(0, max).join('') : ''
function integer(value: unknown, max = Number.MAX_SAFE_INTEGER): number | null {
  if (typeof value !== 'number' && !(typeof value === 'string' && /^\d{1,16}$/.test(value))) return null
  const number = Number(value)
  return Number.isSafeInteger(number) && number >= 0 && number <= max ? number : null
}
function uid(value: unknown): string | null {
  if (typeof value === 'number' && !Number.isSafeInteger(value)) return null
  return (typeof value === 'number' || typeof value === 'string') && /^[1-9]\d{0,19}$/.test(String(value)) ? String(value) : null
}
function score(value: unknown): string | null {
  if (typeof value === 'number') return Number.isSafeInteger(value) && value >= 0 ? String(value) : null
  return typeof value === 'string' && /^\d{1,30}$/.test(value) ? value.replace(/^0+(?=\d)/, '') : null
}
/** 只投影已批准的条目字段；不向renderer发送头像URL、原始响应或账号信息。 */
export function parseAudience(data: any, roomId: string, anchorUid: string, now = Date.now()): AudienceSnapshot {
  if (!Array.isArray(data?.item)) throw new Error('平台未返回有效观众列表，请稍后重试')
  const seen = new Set<string>()
  const members: AudienceMember[] = []
  for (const item of data.item.slice(0, AUDIENCE_LIMIT)) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) continue
    const id = uid(item.uid), user = item.uinfo
    if (id && seen.has(id)) continue
    if (id) seen.add(id)
    const medal = item.medal_info ?? user?.medal
    const medalName = text(medal?.medal_name ?? medal?.name, 64)
    members.push({
      rank: integer(item.rank, 1000000000) || members.length + 1,
      uid: id, nickname: text(item.name ?? user?.base?.name, 64) || (item.is_mystery ? '神秘用户' : '匿名用户'),
      score: score(item.score), wealthLevel: integer(item.wealth_level ?? user?.wealth?.level, 999),
      medal: medalName ? { name: medalName, level: integer(medal.level, 999), targetUid: uid(medal.target_id ?? medal.ruid), lit: medal.is_light === 1 ? true : medal.is_light === 0 ? false : null, intimacy: score(user?.medal?.score) } : null,
      guardLevel: integer(item.guard_level ?? user?.guard?.level, 3), guardExpiry: text(user?.guard?.expired_str, 64) || null,
      officialTitle: text(user?.base?.official_info?.title, 128) || null, hasHeadFrame: !!user?.uhead_frame,
      mystery: item.is_mystery === true || user?.base?.is_mystery === true
    })
  }
  return { roomId, anchorUid, total: integer(data.count), members, fetchedAt: now }
}

/** 只在显式打开时请求两个固定匿名接口，不依赖账号服务/进房，也不保存名单。 */
export class AudienceService {
  private pending = new Map<string, { controller: AbortController; promise: Promise<AudienceSnapshot> }>()
  private closed = false
  constructor(private request: typeof fetch = fetch) {}
  private async get(endpoint: string, params: Record<string, string>, signal: AbortSignal): Promise<any> {
    if (![INIT, RANK].includes(endpoint)) throw new Error('观众接口不在允许范围内')
    const response = await this.request(`${endpoint}?${new URLSearchParams(params)}`, {
      method: 'GET', headers: HEADERS, credentials: 'omit', redirect: 'error', signal
    })
    if (!response.ok) { await response.body?.cancel(); throw new Error('rejected') }
    // 明确限制响应体积，避免平台异常响应让主进程无限缓冲。
    const reader = response.body?.getReader()
    if (!reader) throw new Error('empty response')
    const chunks: Uint8Array[] = []; let bytes = 0
    try {
      while (true) {
        const next = await reader.read()
        if (next.done) break
        bytes += next.value.byteLength
        if (bytes > 2 * 1024 * 1024) { await reader.cancel(); throw new Error('response too large') }
        chunks.push(next.value)
      }
    } finally { reader.releaseLock() }
    const result = JSON.parse(Buffer.concat(chunks).toString('utf8'))
    if (signal.aborted || result?.code !== 0 || !result.data) throw new Error('unavailable')
    return result.data
  }
  list(input: string): Promise<AudienceSnapshot> {
    const roomId = roomIdSchema.parse(input)
    if (this.closed) return Promise.reject(new Error('观众查询已关闭'))
    const previous = this.pending.get(roomId)
    if (previous) return previous.promise
    if (this.pending.size >= 4) return Promise.reject(new Error('正在查询的观众列表过多，请稍后重试'))
    const controller = new AbortController(), signal = AbortSignal.any([controller.signal, AbortSignal.timeout(12000)])
    const promise = (async () => {
      const init = await this.get(INIT, { id: roomId }, signal)
      const real = roomIdSchema.safeParse(String(init.room_id)), anchor = uid(init.uid)
      if (!real.success || !anchor) throw new Error('invalid room identity')
      const data = await this.get(RANK, { room_id: real.data, ruid: anchor, type: 'online_rank', switch: 'contribution_rank', page: '1', page_size: String(AUDIENCE_LIMIT), platform: 'web', web_location: '444.8' }, signal)
      return parseAudience(data, real.data, anchor)
    })().catch(() => { throw new Error(controller.signal.aborted ? '观众查询已取消' : '观众列表暂不可用，请稍后重新打开重试') }).finally(() => {
      if (this.pending.get(roomId)?.controller === controller) this.pending.delete(roomId)
    })
    this.pending.set(roomId, { controller, promise })
    return promise
  }
  clear(): void { for (const pending of this.pending.values()) pending.controller.abort(); this.pending.clear() }
  dispose(): void { this.closed = true; this.clear() }
}
