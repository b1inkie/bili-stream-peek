import { randomUUID } from 'node:crypto'
import { DANMAKU_PAGE_SIZE, type DanmakuBatch, type DanmakuContent, type DanmakuHistory, type DanmakuMode } from '../../shared/danmaku'
import { MAX_ROOMS, roomIdSchema } from '../../shared/contracts'
import type { GuestDanmakuConnection, GuestDanmakuProvider } from './provider'
import type { AccountDanmakuSource, RoomDanmakuSources } from './source'
import { DanmakuHistoryCache, type RoomDanmakuHistory } from './history'
import type { DanmakuHistoryRepository } from './history-store'

interface Session {
  id: string; roomId: string; controller: AbortController; connection?: GuestDanmakuConnection; unsubscribe?: () => void;
  source?: AccountDanmakuSource; mode: DanmakuMode; revision: number; phase: DanmakuBatch['phase']; error?: string;
  history: RoomDanmakuHistory; historyRevision: number; lastRead: number; timer: ReturnType<typeof setInterval>
}
/** 连接与按房间的今日缓存分离；关闭订阅不删历史，只在下次打开时清除非今日消息。 */
export class DanmakuService {
  private sessions = new Map<string, Session>()
  private disposed = false
  private unobserve?: () => void
  private cache: DanmakuHistoryCache
  constructor(private provider: GuestDanmakuProvider, private now = Date.now, private sources?: RoomDanmakuSources, repository?: DanmakuHistoryRepository) {
    this.cache = new DanmakuHistoryCache(now, repository)
    this.unobserve = sources?.onDanmakuSourceChange(roomId => {
      for (const session of this.sessions.values()) {
        if (session.roomId !== roomId) continue
        const source = this.sources?.getDanmakuSource(roomId)
        if (source !== session.source) this.connect(session, source)
      }
    })
  }
  async prepare(roomId: string): Promise<void> {
    roomIdSchema.parse(roomId)
    if (this.disposed) throw new Error('弹幕模块已关闭')
    await this.cache.prepare(roomId)
    if (this.disposed) throw new Error('弹幕模块已关闭')
  }
  start(roomId: string): string {
    roomIdSchema.parse(roomId)
    if (this.disposed) throw new Error('弹幕模块已关闭')
    for (const session of this.sessions.values()) if (session.roomId === roomId) this.stop(session.id)
    if (this.sessions.size >= MAX_ROOMS) throw new Error('弹幕连接已达上限')
    const id = randomUUID(), history = this.cache.open(roomId)
    const session: Session = {
      id, roomId, controller: new AbortController(), mode: 'guest', revision: 0, phase: 'connecting', history, historyRevision: history.revision, lastRead: this.now(),
      timer: setInterval(() => { if (this.now() - session.lastRead > 15000) this.stop(id) }, 5000)
    }
    this.sessions.set(id, session)
    this.connect(session, this.sources?.getDanmakuSource(roomId))
    return id
  }
  private release(session: Session): void {
    session.controller.abort(); session.unsubscribe?.(); session.unsubscribe = undefined
    session.connection?.close(); session.connection = undefined
  }
  private connect(session: Session, source?: AccountDanmakuSource): void {
    // 先中止旧来源，晚到消息/连接由revision屏障拒绝；保留已收消息、订阅ID和单调cursor。
    this.release(session)
    session.controller = new AbortController(); session.source = source; session.mode = source ? 'account' : 'guest'
    session.revision++; session.phase = 'connecting'; session.error = undefined
    const revision = session.revision, controller = session.controller
    const current = () => this.sessions.get(session.id) === session && session.revision === revision && !controller.signal.aborted
    const failed = () => {
      if (!current()) return
      session.phase = 'error'; session.error = '弹幕已断开，请关闭后重新开启'
      this.release(session)
    }
    const messages = (items: DanmakuContent[]) => {
      if (!current()) return
      this.cache.append(session.history, items)
    }
    if (source) {
      try { session.unsubscribe = source.subscribe(messages); session.phase = 'connected' } catch { failed() }
      return
    }
    void this.provider.connect(session.roomId, controller.signal, messages, failed).then(connection => {
      if (!current()) { connection.close(); return }
      session.connection = connection; session.phase = 'connected'
    }).catch(failed) // 原始网络异常、凭据及认证参数绝不经IPC或日志透出。
  }
  read(id: string, after: number): DanmakuBatch {
    const session = this.sessions.get(id)
    if (!session) throw new Error('弹幕订阅已结束')
    session.lastRead = this.now()
    const reset = session.historyRevision !== session.history.revision
    session.historyRevision = session.history.revision
    const messages = session.history.messages.filter(message => message.id > after).slice(0, DANMAKU_PAGE_SIZE)
    const cursor = messages.at(-1)?.id ?? Math.max(after, session.history.sequence)
    return { phase: session.phase, mode: session.mode, revision: session.revision, ...(session.error ? { error: session.error } : {}), messages: messages.map(message => ({ ...message })), cursor, day: session.history.day, reset, ...(this.cache.error(session.roomId) ? { storageError: this.cache.error(session.roomId) } : {}) }
  }
  history(roomId: string, before?: number): DanmakuHistory {
    roomIdSchema.parse(roomId)
    if (this.disposed) throw new Error('弹幕模块已关闭')
    if (before !== undefined && (!Number.isSafeInteger(before) || before <= 0)) throw new Error('弹幕历史游标无效')
    return this.cache.page(roomId, before)
  }
  stop(id: string): null {
    const session = this.sessions.get(id)
    if (!session) return null
    this.sessions.delete(id); clearInterval(session.timer); this.release(session)
    return null
  }
  retain(roomIds: string[]): void { const allowed = new Set(roomIds); for (const [id, session] of this.sessions) if (!allowed.has(session.roomId)) this.stop(id) }
  clear(): void { for (const id of this.sessions.keys()) this.stop(id) }
  flush(): Promise<void> { return this.cache.flush() }
  dispose(): void { this.disposed = true; this.unobserve?.(); this.unobserve = undefined; this.clear(); this.cache.close() }
}
