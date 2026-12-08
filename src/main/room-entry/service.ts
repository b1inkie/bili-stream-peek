import { createHash, randomUUID } from 'node:crypto'
import type { RoomEntryStatus } from '../../shared/room-entry'
import { roomEntryRequestSchema } from '../../shared/room-entry'
import { roomIdSchema } from '../../shared/contracts'
import { AccountError, SessionExpiredError } from '../accounts/model'
import type { AccountService } from '../accounts/service'
import type { RoomConnection, RoomEntryProvider } from './provider'
import type { DanmakuContent } from '../../shared/danmaku'
import type { AccountDanmakuSource, RoomDanmakuSources } from '../danmaku/source'
import { danmakuSendSchema, danmakuTextProblem, resolveDanmakuSendLimit, type DanmakuSendRequest } from '../../shared/danmaku-send'
interface SendAttempt { fingerprint: string; result: Promise<null> }

interface Session { status: RoomEntryStatus; controller: AbortController; connection?: RoomConnection; isCurrent?: () => boolean; timer?: ReturnType<typeof setInterval>; pending?: Promise<RoomEntryStatus>; source: AccountDanmakuSource; listeners: Set<(items: DanmakuContent[]) => void>; attempts: Map<string, SendAttempt>; sending: boolean; lastSendAt?: number }
/** 只在内存保留显式进房会话，不持久化，不因播放、恢复布局或账号切换自动进入。 */
export class RoomEntryService implements RoomDanmakuSources {
  private sessions = new Map<string, Session>()
  private closed = false
  private sourceListeners = new Set<(roomId: string) => void>()
  constructor(private accounts: Pick<AccountService, 'roomIdentity'>, private provider: RoomEntryProvider) {}
  list(): RoomEntryStatus[] { return [...this.sessions.values()].map(session => ({ ...session.status })) }
  getDanmakuSource(roomId: string): AccountDanmakuSource | undefined {
    const session = this.sessions.get(roomId)
    if (!session || session.status.phase !== 'entered' || !session.isCurrent?.()) return undefined
    return session.source
  }
  onDanmakuSourceChange(listener: (roomId: string) => void): () => void {
    this.sourceListeners.add(listener)
    return () => { this.sourceListeners.delete(listener) }
  }
  private sourceChanged(roomId: string): void {
    for (const listener of this.sourceListeners) { try { listener(roomId) } catch { /* 只读订阅失败不改变进房结果，不记录消息或身份。 */ } }
  }
  enter(roomId: string, accountId: string): Promise<RoomEntryStatus> {
    roomEntryRequestSchema.parse({ roomId, accountId })
    if (this.closed) return Promise.reject(new AccountError('进房模块已关闭'))
    const existing = this.sessions.get(roomId)
    if (existing) {
      if (existing.status.accountId !== accountId) return Promise.reject(new AccountError('请先退出当前直播间，再选择其他账号'))
      return existing.pending || Promise.resolve({ ...existing.status })
    }
    if (this.sessions.size >= 24) return Promise.reject(new AccountError('进房数量已达上限，请先退出部分直播间'))
    const listeners = new Set<(items: DanmakuContent[]) => void>()
    const source: AccountDanmakuSource = { subscribe: listener => {
      const active = this.sessions.get(roomId)
      if (!active || active.source !== source || active.status.phase !== 'entered' || !active.isCurrent?.()) throw new AccountError('账号弹幕会话已结束')
      listeners.add(listener)
      return () => { listeners.delete(listener) }
    } }
    const session: Session = { status: { roomId, accountId, accountName: '', phase: 'entering', sessionId: randomUUID() }, controller: new AbortController(), source, listeners, attempts: new Map(), sending: false }
    this.sessions.set(roomId, session)
    session.pending = this.connect(roomId, accountId, session)
    return session.pending
  }
  private async connect(roomId: string, accountId: string, session: Session): Promise<RoomEntryStatus> {
    const current = () => !session.controller.signal.aborted && this.sessions.get(roomId) === session
    try {
      const identity = await this.accounts.roomIdentity(accountId, session.controller.signal)
      if (!current() || !identity.isCurrent()) throw new AccountError('进房已取消或账号已变更')
      session.isCurrent = identity.isCurrent
      session.status.accountName = identity.account.name
      const connection = await this.provider.enter(roomId, identity.credentials, session.controller.signal, () => { if (current()) this.leave(roomId) }, items => {
        if (!current() || session.status.phase !== 'entered' || !identity.isCurrent()) return
        for (const listener of session.listeners) { try { listener(items) } catch { /* 单个消费者失败不能断开账号进房会话。 */ } }
      })
      if (!current() || !identity.isCurrent()) { connection.close(); throw new AccountError('进房已取消或账号已变更') }
      session.connection = connection
      session.status = { ...session.status, phase: 'entered', enteredAt: Date.now(), danmakuLimit: resolveDanmakuSendLimit(connection.danmakuLimit) }
      session.timer = setInterval(() => { if (!identity.isCurrent()) this.leave(roomId) }, 1000)
      this.sourceChanged(roomId)
      return { ...session.status }
    } catch (error) {
      if (this.sessions.get(roomId) === session) this.leave(roomId)
      if (error instanceof AccountError) throw error
      throw new AccountError('进入直播间失败，请稍后重试')
    } finally { session.pending = undefined }
  }
  /** 发送只绑定已确认的当前会话；renderer不能指定账号或请求任意带凭据接口。 */
  async send(input: DanmakuSendRequest): Promise<null> {
    const checked = danmakuSendSchema.safeParse(input)
    if (!checked.success) throw new AccountError('弹幕参数无效，请检查字数后重试')
    const { roomId, sessionId, requestId, text } = checked.data
    const session = this.sessions.get(roomId)
    if (this.closed || !session || session.status.phase !== 'entered' || session.status.sessionId !== sessionId || !session.isCurrent?.() || session.controller.signal.aborted) throw new AccountError('请先以有效账号进入该直播间，再发送弹幕')
    if (!session.connection?.send) throw new AccountError('当前进房会话不支持发送，请退出后重新进入')
    const problem = danmakuTextProblem(text, resolveDanmakuSendLimit(session.status.danmakuLimit).maxLength)
    if (problem) throw new AccountError(problem)
    const fingerprint = createHash('sha256').update(text).digest('hex')
    const previous = session.attempts.get(requestId)
    if (previous) {
      if (previous.fingerprint !== fingerprint) throw new AccountError('发送请求已使用，请重新操作')
      return previous.result // 同requestId即使超时/失败也不再次发网，防止IPC重复投递。
    }
    if (session.sending) throw new AccountError('上一条弹幕仍在发送，请勿重复提交')
    if (session.lastSendAt !== undefined && Date.now() - session.lastSendAt < 1500) throw new AccountError('请稍后再发送弹幕')
    if (session.attempts.size >= 256) throw new AccountError('当前会话发送次数已达安全上限，请重新进入直播间')
    session.sending = true; session.lastSendAt = Date.now()
    const result = Promise.resolve().then(async (): Promise<null> => {
      if (session.controller.signal.aborted || !session.isCurrent?.() || this.sessions.get(roomId) !== session) throw new AccountError('直播间会话已结束，未发送')
      await session.connection!.send!(text)
      return null
    }).catch(error => {
      if (error instanceof SessionExpiredError && this.sessions.get(roomId) === session) this.leave(roomId)
      if (error instanceof AccountError) throw error
      throw new AccountError('发送结果未确认，请检查直播间后再决定是否重发')
    }).finally(() => { session.sending = false })
    session.attempts.set(requestId, { fingerprint, result })
    return result
  }
  leave(roomId: string): null {
    roomIdSchema.parse(roomId)
    const session = this.sessions.get(roomId)
    if (!session) return null
    this.sessions.delete(roomId); clearInterval(session.timer)
    session.controller.abort(); session.connection?.close()
    session.listeners.clear()
    this.sourceChanged(roomId)
    return null
  }
  leaveAccount(accountId: string): void { for (const [id, session] of this.sessions) if (session.status.accountId === accountId) this.leave(id) }
  retain(roomIds: string[]): void { const allowed = new Set(roomIds); for (const id of this.sessions.keys()) if (!allowed.has(id)) this.leave(id) }
  clear(): void { for (const id of this.sessions.keys()) this.leave(id) }
  dispose(): void { this.closed = true; this.clear(); this.sourceListeners.clear() }
}
