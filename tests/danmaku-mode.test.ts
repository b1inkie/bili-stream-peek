import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { randomUUID } from 'node:crypto'
import { DanmakuService } from '../src/main/danmaku/service'
import { RoomEntryService } from '../src/main/room-entry/service'
import type { GuestDanmakuProvider } from '../src/main/danmaku/provider'
import type { RoomEntryProvider } from '../src/main/room-entry/provider'
import type { DanmakuContent } from '../src/shared/danmaku'
import type { Credentials } from '../src/main/accounts/model'

beforeEach(() => vi.useFakeTimers())
afterEach(() => vi.useRealTimers())
const credentials: Credentials = { cookies: [{ name: 'SESSDATA', value: 'synthetic-secret' }, { name: 'bili_jct', value: 'synthetic-csrf' }, { name: 'DedeUserID', value: '123' }], refreshToken: 'synthetic-refresh' }
const account = { id: randomUUID(), uid: '123', name: '测试进房账号', state: 'valid' as const, updatedAt: 1 }
const text = (value: string): DanmakuContent[] => [{ text: value, username: '平台昵称', color: '#ffffff' }]
async function turns() { for (let i = 0; i < 10; i++) await Promise.resolve() }
function fixture() {
  let valid = true
  const accounts = { roomIdentity: vi.fn(async (_id: string, _signal: AbortSignal) => ({ account, credentials, isCurrent: () => valid })) }
  const closeAccount = vi.fn(), closeGuest = vi.fn()
  const authenticated: RoomEntryProvider = { enter: vi.fn(async () => ({ close: closeAccount })) }
  const guest: GuestDanmakuProvider = { connect: vi.fn(async () => ({ close: closeGuest })) }
  const rooms = new RoomEntryService(accounts, authenticated)
  const danmaku = new DanmakuService(guest, Date.now, rooms)
  const cleanup = () => { danmaku.dispose(); rooms.dispose() }
  return { accounts, authenticated, guest, closeAccount, closeGuest, rooms, danmaku, cleanup, invalidate: () => { valid = false } }
}
describe('进退房驱动的弹幕来源切换', () => {
  it('游客→该房间已选账号→退出恢复游客；共用认证连接，保留已收消息且cursor单调，不重复发送旧消息', async () => {
    const f = fixture()
    try {
      const id = f.danmaku.start('6'); await turns()
      const guestCall = vi.mocked(f.guest.connect).mock.calls[0]
      guestCall[2](text('游客弹幕'))
      const before = f.danmaku.read(id, 0)
      expect(before).toMatchObject({ mode: 'guest', revision: 1, phase: 'connected', cursor: 1 })
      await f.rooms.enter('6', account.id)
      expect(f.closeGuest).toHaveBeenCalledTimes(1)
      expect(guestCall[1].aborted).toBe(true)
      expect(f.authenticated.enter).toHaveBeenCalledTimes(1)
      expect(vi.mocked(f.authenticated.enter).mock.calls[0][1]).toBe(credentials)
      expect(f.danmaku.read(id, before.cursor)).toMatchObject({ mode: 'account', revision: 2, phase: 'connected', messages: [] })
      expect(f.danmaku.read(id, 0).messages.map(item => item.text)).toEqual(['游客弹幕'])
      guestCall[2](text('旧游客消息')); guestCall[3]()
      vi.mocked(f.authenticated.enter).mock.calls[0][4](text('账号弹幕'))
      const inside = f.danmaku.read(id, before.cursor)
      expect(inside.messages.map(item => item.text)).toEqual(['账号弹幕'])
      expect(inside.cursor).toBe(2)
      f.rooms.leave('6'); await turns()
      expect(f.closeAccount).toHaveBeenCalledTimes(1)
      expect(f.guest.connect).toHaveBeenCalledTimes(2)
      expect(f.danmaku.read(id, inside.cursor)).toMatchObject({ mode: 'guest', revision: 3, messages: [] })
      expect(f.danmaku.read(id, 0).messages.map(item => item.text)).toEqual(['游客弹幕', '账号弹幕'])
      vi.mocked(f.authenticated.enter).mock.calls[0][4](text('旧账号消息'))
      vi.mocked(f.guest.connect).mock.calls[1][2](text('恢复游客弹幕'))
      const after = f.danmaku.read(id, inside.cursor)
      expect(after.messages.map(item => item.text)).toEqual(['恢复游客弹幕'])
      expect(f.danmaku.read(id, 0).messages.map(item => item.text)).toEqual(['游客弹幕', '账号弹幕', '恢复游客弹幕'])
      expect(after.cursor).toBe(3)
      for (const value of ['synthetic-secret', 'synthetic-refresh', 'synthetic-csrf', 'cookies', 'SESSDATA', account.id]) expect(JSON.stringify(after)).not.toContain(value)
    } finally { f.cleanup() }
  })
  it('同日退房后重新进房以及关闭再开弹幕，账号历史不被游客/新会话覆盖，已读弹幕不会作为新增重播', async () => {
    const f = fixture()
    try {
      await f.rooms.enter('6', account.id)
      const firstSession = f.rooms.list()[0].sessionId
      let id = f.danmaku.start('6')
      vi.mocked(f.authenticated.enter).mock.calls[0][4](text('第一次进房收到的评论'))
      const read = f.danmaku.read(id, 0)
      f.rooms.leave('6'); await turns()
      await f.rooms.enter('6', account.id)
      expect(f.rooms.list()[0].sessionId).not.toBe(firstSession)
      expect(f.danmaku.history('6').messages.map(item => item.text)).toEqual(['第一次进房收到的评论'])
      expect(f.danmaku.read(id, read.cursor).messages).toEqual([])
      f.danmaku.stop(id)
      const restored = f.danmaku.history('6')
      expect(restored.messages.map(item => item.text)).toEqual(['第一次进房收到的评论'])
      id = f.danmaku.start('6')
      expect(f.danmaku.read(id, restored.cursor).messages).toEqual([])
      vi.mocked(f.authenticated.enter).mock.calls[1][4](text('第二次进房的新评论'))
      expect(f.danmaku.history('6').messages.map(item => item.text)).toEqual(['第一次进房收到的评论', '第二次进房的新评论'])
      expect(f.danmaku.read(id, restored.cursor).messages.map(item => item.text)).toEqual(['第二次进房的新评论'])
    } finally { f.cleanup() }
  })
  it('已进房再开弹幕只订阅消息；暂停/关闭仅解除订阅，不退房，不重开停止的弹幕', async () => {
    const f = fixture()
    try {
      await f.rooms.enter('6', account.id)
      const id = f.danmaku.start('6')
      expect(f.danmaku.read(id, 0)).toMatchObject({ mode: 'account', phase: 'connected' })
      expect(f.guest.connect).not.toHaveBeenCalled()
      f.danmaku.stop(id)
      expect(f.closeAccount).not.toHaveBeenCalled()
      expect(f.rooms.list()[0].phase).toBe('entered')
      f.rooms.leave('6'); await turns()
      expect(f.guest.connect).not.toHaveBeenCalled()
      await f.rooms.enter('6', account.id)
      expect(f.guest.connect).not.toHaveBeenCalled()
      const resumed = f.danmaku.start('6')
      expect(f.danmaku.read(resumed, 0).mode).toBe('account')
      expect(f.authenticated.enter).toHaveBeenCalledTimes(2) // 仅两次用户进房，开关弹幕不进房。
      f.danmaku.retain([])
      expect(f.closeAccount).toHaveBeenCalledTimes(1)
      expect(f.rooms.list()[0].phase).toBe('entered')
    } finally { f.cleanup() }
  })
  it('进房中/失败不提前成为账号模式；慢游客连接晚到会主动关闭，不覆盖认证源', async () => {
    const f = fixture()
    let finishGuest!: (value: { close: typeof f.closeGuest }) => void
    vi.mocked(f.guest.connect).mockImplementationOnce(() => new Promise(resolve => { finishGuest = resolve }))
    try {
      const id = f.danmaku.start('6')
      let finishEntry!: (value: { close: typeof f.closeAccount }) => void
      vi.mocked(f.authenticated.enter).mockImplementationOnce(async (_room, _credentials, _signal, _disconnect, messages) => {
        messages(text('认证完成前的消息'))
        return new Promise(resolve => { finishEntry = resolve })
      })
      const pending = f.rooms.enter('6', account.id); await turns()
      expect(f.danmaku.read(id, 0)).toMatchObject({ mode: 'guest', phase: 'connecting', messages: [] })
      finishEntry({ close: f.closeAccount }); await pending
      finishGuest({ close: f.closeGuest }); await turns()
      expect(f.closeGuest).toHaveBeenCalledTimes(1)
      expect(f.danmaku.read(id, 0)).toMatchObject({ mode: 'account', phase: 'connected', messages: [] })
      f.rooms.leave('6'); await turns()
      vi.mocked(f.authenticated.enter).mockRejectedValueOnce(new Error('secret-response'))
      await expect(f.rooms.enter('6', account.id)).rejects.toThrow('进入直播间失败')
      expect(f.danmaku.read(id, 0).mode).toBe('guest')
      expect(f.guest.connect).toHaveBeenCalledTimes(2) // 进房失败不无意义重连游客。
    } finally { f.cleanup() }
  })
  it.each(['disconnect', 'remove', 'expired'] as const)('%s时恢复游客且隔离其他房间，不偷偷改用默认账号', async reason => {
    const f = fixture()
    try {
      const first = f.danmaku.start('6'), other = f.danmaku.start('7'); await turns()
      await f.rooms.enter('6', account.id)
      expect(f.danmaku.read(other, 0).mode).toBe('guest')
      if (reason === 'disconnect') vi.mocked(f.authenticated.enter).mock.calls[0][3]()
      else if (reason === 'remove') f.rooms.leaveAccount(account.id)
      else { f.invalidate(); await vi.advanceTimersByTimeAsync(1000) }
      await turns()
      expect(f.danmaku.read(first, 0).mode).toBe('guest')
      expect(f.danmaku.read(other, 0).revision).toBe(1)
      expect(f.authenticated.enter).toHaveBeenCalledTimes(1)
      expect(f.accounts.roomIdentity).toHaveBeenCalledTimes(1)
    } finally { f.cleanup() }
  })
  it('同房退出后换账号只订阅新进房来源，不复用旧账号或默认为另一个账号，也不影响其他消费者', async () => {
    const f = fixture(), second = { ...account, id: randomUUID(), uid: '456' }
    try {
      const id = f.danmaku.start('6'); await turns()
      await f.rooms.enter('6', account.id)
      const old = f.rooms.getDanmakuSource('6')!
      f.rooms.leave('6')
      f.accounts.roomIdentity.mockResolvedValueOnce({ account: second, credentials, isCurrent: () => true })
      await f.rooms.enter('6', second.id)
      expect(f.accounts.roomIdentity.mock.calls.map(([id]) => id)).toEqual([account.id, second.id])
      expect(f.rooms.list()[0].accountId).toBe(second.id)
      expect(() => old.subscribe(vi.fn())).toThrow('已结束')
      const source = f.rooms.getDanmakuSource('6')!
      const failed = source.subscribe(() => { throw new Error('consumer failure') })
      vi.mocked(f.authenticated.enter).mock.calls[0][4](text('旧账号不允许到达'))
      vi.mocked(f.authenticated.enter).mock.calls[1][4](text('新账号弹幕'))
      expect(f.danmaku.read(id, 0).messages.map(item => item.text)).toEqual(['新账号弹幕'])
      expect(f.rooms.list()[0].phase).toBe('entered')
      failed()
      expect(f.authenticated.enter).toHaveBeenCalledTimes(2)
    } finally { f.cleanup() }
  })
  it('退出时尚未读走的弹幕仍可增量读取，游客恢复失败也不删除已收消息，后续消息按100条分页不跳过', async () => {
    const f = fixture()
    try {
      await f.rooms.enter('6', account.id)
      const id = f.danmaku.start('6')
      const emitAccount = vi.mocked(f.authenticated.enter).mock.calls[0][4]
      emitAccount(text('退出前已收到但尚未读走'))
      vi.mocked(f.guest.connect).mockRejectedValueOnce(new Error('network-unavailable'))
      f.rooms.leave('6'); await turns()
      const exited = f.danmaku.read(id, 0)
      expect(exited).toMatchObject({ mode: 'guest', phase: 'error', cursor: 1 })
      expect(exited.messages.map(item => item.text)).toEqual(['退出前已收到但尚未读走'])
      emitAccount(text('退出后晚到的消息'))
      expect(f.danmaku.read(id, 0).cursor).toBe(1)
      await f.rooms.enter('6', account.id)
      vi.mocked(f.authenticated.enter).mock.calls[1][4](Array.from({ length: 100 }, (_, index) => text(`新消息${index}`)[0]))
      expect(f.danmaku.read(id, 0).cursor).toBe(100)
      expect(f.danmaku.read(id, 0).messages).toHaveLength(100)
      expect(f.danmaku.read(id, 0).messages.some(item => item.text === '退出前已收到但尚未读走')).toBe(true)
      expect(f.danmaku.read(id, 100).messages.map(item => item.text)).toEqual(['新消息99'])
    } finally { f.cleanup() }
  })
  it('游客失败后进入可恢复认证弹幕；旧只读源失效且关应用不重连游客', async () => {
    const f = fixture()
    try {
      vi.mocked(f.guest.connect).mockRejectedValueOnce(new Error('unsafe'))
      const id = f.danmaku.start('6'); await turns()
      expect(f.danmaku.read(id, 0).phase).toBe('error')
      await f.rooms.enter('6', account.id)
      expect(f.danmaku.read(id, 0)).toMatchObject({ mode: 'account', phase: 'connected', revision: 2 })
      const source = f.rooms.getDanmakuSource('6')!
      const consumer = vi.fn()
      const unsubscribe = source.subscribe(consumer); unsubscribe()
      vi.mocked(f.authenticated.enter).mock.calls[0][4](text('不应再分发'))
      expect(consumer).not.toHaveBeenCalled()
      f.cleanup()
      expect(() => source.subscribe(consumer)).toThrow('已结束')
      expect(f.guest.connect).toHaveBeenCalledTimes(1)
      expect(f.closeAccount).toHaveBeenCalledTimes(1)
    } finally { f.cleanup() }
  })
})
