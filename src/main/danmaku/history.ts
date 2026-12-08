import { DANMAKU_HISTORY_LIMIT, DANMAKU_PAGE_SIZE, type DanmakuContent, type DanmakuHistory, type DanmakuMessage } from '../../shared/danmaku'
import { danmakuDay, danmakuMessageDay } from '../../shared/danmaku-time'
import type { DanmakuHistoryRepository } from './history-store'
import { danmakuEmoteSchema } from '../../shared/danmaku-emote'

export interface RoomDanmakuHistory { day: string; revision: number; sequence: number; messages: DanmakuMessage[] }
/** 内存浏览缓存+分房间本地仓储。只在再次打开时清非今日，不在午夜清理；接收停止不删历史。 */
export class DanmakuHistoryCache {
  private rooms = new Map<string, RoomDanmakuHistory>()
  private loading = new Map<string, Promise<void>>()
  private prepared = new Set<string>()
  private dirty = new Map<string, number>()
  private errors = new Map<string, string>()
  private version = 0
  private timer?: ReturnType<typeof setTimeout>
  private queue: Promise<void> = Promise.resolve()
  private closed = false
  constructor(private now = Date.now, private repository?: DanmakuHistoryRepository) {}
  async prepare(roomId: string): Promise<void> {
    if (this.closed) throw new Error('弹幕历史已关闭')
    if (!this.repository || this.prepared.has(roomId)) return
    let pending = this.loading.get(roomId)
    if (!pending) {
      pending = this.repository.load(roomId).then(document => {
        if (document) {
          const room = this.get(roomId)
          room.day = document.day; room.sequence = document.sequence; room.messages = document.messages
        }
        this.prepared.add(roomId); this.errors.delete(roomId)
      }).catch(() => { throw new Error('本地弹幕历史无法读取，原文件已保留，未覆盖') }).finally(() => { this.loading.delete(roomId) })
      this.loading.set(roomId, pending)
    }
    await pending
  }
  private changed(room: RoomDanmakuHistory): void {
    if (!this.repository) return
    const roomId = [...this.rooms].find(([, entry]) => entry === room)?.[0]
    if (!roomId || !this.prepared.has(roomId)) return
    this.dirty.set(roomId, ++this.version)
    if (!this.closed && !this.timer) this.timer = setTimeout(() => { this.timer = undefined; void this.flush().catch(() => {}) }, 1000)
  }
  error(roomId: string): string | undefined { return this.errors.get(roomId) }
  async flush(): Promise<void> {
    clearTimeout(this.timer); this.timer = undefined
    const operation = this.queue.catch(() => {}).then(async () => {
      if (!this.repository) return
      let failed = false
      for (const [roomId, version] of [...this.dirty]) {
        const room = this.rooms.get(roomId)
        if (!room) continue
        try {
          await this.repository.save({ version: 1, roomId, day: room.day, sequence: room.sequence, messages: room.messages.map(message => ({ ...message })) })
          if (this.dirty.get(roomId) === version) this.dirty.delete(roomId)
          this.errors.delete(roomId)
        } catch {
          this.errors.set(roomId, '弹幕历史未能保存到本地，请检查磁盘空间和目录权限')
          failed = true // 单房失败不能阻止其他房间的最后一批保存。
        }
      }
      await this.repository.flush().catch(() => { failed = true })
      if (failed) throw new Error('弹幕历史保存失败，请检查磁盘空间和目录权限')
    })
    this.queue = operation
    return operation
  }
  close(): void { this.closed = true; clearTimeout(this.timer); this.timer = undefined }
  private get(roomId: string): RoomDanmakuHistory {
    let room = this.rooms.get(roomId)
    if (!room) {
      if (this.rooms.size >= 64) throw new Error('弹幕缓存房间数量已达上限')
      room = { day: danmakuDay(this.now()), revision: 0, sequence: 0, messages: [] }
      this.rooms.set(roomId, room)
    }
    return room
  }
  open(roomId: string): RoomDanmakuHistory {
    if (this.repository && !this.prepared.has(roomId)) throw new Error('本地弹幕历史尚未恢复')
    const room = this.get(roomId), now = this.now(), today = danmakuDay(now)
    const messages = room.messages.filter(message => danmakuMessageDay(message, now) === today)
    if (messages.length !== room.messages.length || room.day !== today) {
      if (messages.length !== room.messages.length) room.revision++
      room.messages = messages; room.day = today; this.changed(room)
    }
    return room
  }
  append(room: RoomDanmakuHistory, items: DanmakuContent[]): void {
    const receivedAt = this.now()
    for (const item of items.slice(0, 100)) {
      const checked = danmakuEmoteSchema.array().max(8).safeParse(item.emotes)
      const emotes = checked.success && checked.data.length ? checked.data.map(emote => ({ ...emote })) : undefined
      room.messages.push({ id: ++room.sequence, text: item.text, color: item.color, receivedAt, ...(item.username ? { username: item.username } : {}), ...(item.sentAt !== undefined ? { sentAt: item.sentAt } : {}), ...(emotes ? { emotes } : {}) })
    }
    // 持续观看跨午夜时不按日期清理；独立安全上限防止长时间高流量耗尽内存。
    if (room.messages.length > DANMAKU_HISTORY_LIMIT) room.messages.splice(0, room.messages.length - DANMAKU_HISTORY_LIMIT)
    if (items.length) this.changed(room)
  }
  page(roomId: string, before?: number): DanmakuHistory {
    // 只有首次打开属于“下次进入”；在同一次浏览中翻页不会触发跨日清理。
    const room = before === undefined ? this.open(roomId) : this.get(roomId)
    const eligible = before === undefined ? room.messages : room.messages.filter(message => message.id < before)
    return { day: room.day, messages: eligible.slice(-DANMAKU_PAGE_SIZE).map(message => ({ ...message })), cursor: room.sequence, hasMore: eligible.length > DANMAKU_PAGE_SIZE, ...(this.error(roomId) ? { storageError: this.error(roomId) } : {}) }
  }
  clear(): void { this.rooms.clear(); this.dirty.clear(); this.prepared.clear() }
}
