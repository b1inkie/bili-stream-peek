import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { DanmakuHistoryCache } from '../src/main/danmaku/history'
import { DanmakuService } from '../src/main/danmaku/service'
import { DANMAKU_HISTORY_LIMIT, DANMAKU_PAGE_SIZE, danmakuHistorySchema, type DanmakuContent } from '../src/shared/danmaku'

beforeEach(() => { vi.useFakeTimers(); vi.setSystemTime(new Date(2026, 5, 1, 23, 59, 50)) })
afterEach(() => vi.useRealTimers())
const text = (value: string, sentAt?: number): DanmakuContent => ({ text: value, color: '#ffffff', ...(sentAt !== undefined ? { sentAt } : {}) })
describe('按房间按本地日历的弹幕内存缓存', () => {
  it('首次恢复100条，按before每次向前100条，顺序稳定、无重叠、返回复制且与其他房间隔离', () => {
    const cache = new DanmakuHistoryCache(), room = cache.open('6')
    for (let page = 0; page < 3; page++) cache.append(room, Array.from({ length: 100 }, (_, index) => text(`正文${page * 100 + index + 1}`)))
    expect(DANMAKU_PAGE_SIZE).toBe(100)
    const recent = cache.page('6')
    expect(recent.messages.map(message => message.id)).toEqual(Array.from({ length: 100 }, (_, index) => index + 201))
    expect(recent).toMatchObject({ day: '2026-06-01', cursor: 300, hasMore: true })
    const middle = cache.page('6', recent.messages[0].id), first = cache.page('6', middle.messages[0].id)
    expect(middle.messages.map(message => message.id)).toEqual(Array.from({ length: 100 }, (_, index) => index + 101))
    expect(first.messages.map(message => message.id)).toEqual(Array.from({ length: 100 }, (_, index) => index + 1))
    expect(first.hasMore).toBe(false)
    expect(cache.page('6', 1).messages).toEqual([])
    first.messages[0].text = '无法修改缓存'
    expect(cache.page('6', 101).messages[0].text).toBe('正文1')
    expect(cache.page('7').messages).toEqual([])
  })
  it('跨午夜持续接收/翻页不主动删，下一次打开才清非今日；发送时间优先、缺失按接收时间', () => {
    const cache = new DanmakuHistoryCache(), room = cache.open('6')
    cache.append(room, [text('昨天')])
    vi.setSystemTime(new Date(2026, 5, 2, 0, 0, 10))
    cache.append(room, [text('今天'), text('今天收到但昨天发送', new Date(2026, 5, 1, 23, 59).getTime())])
    expect(room.messages.map(message => message.text)).toEqual(['昨天', '今天', '今天收到但昨天发送'])
    expect(cache.page('6', 100).messages).toHaveLength(3) // 继续翻页不清理。
    expect(room.revision).toBe(0)
    const reopened = cache.page('6')
    expect(reopened.messages.map(message => message.text)).toEqual(['今天'])
    expect(reopened).toMatchObject({ day: '2026-06-02', cursor: 3 })
    expect(room.revision).toBe(1)
    expect(cache.open('6').revision).toBe(1)
    cache.append(room, [text('再次接收')])
    expect(cache.page('6').messages.map(message => message.id)).toEqual([2, 4]) // 清理不重置id。
  })
  it('单房缓存有安全上限但分页不截成100条；clear只在进程销毁使用', () => {
    const cache = new DanmakuHistoryCache(), room = cache.open('6')
    for (let batch = 0; batch <= DANMAKU_HISTORY_LIMIT / 100; batch++) cache.append(room, Array.from({ length: 100 }, () => text('有界消息')))
    expect(room.messages).toHaveLength(DANMAKU_HISTORY_LIMIT)
    expect(room.messages[0].id).toBe(101)
    expect(cache.page('6').messages).toHaveLength(100)
    expect(cache.page('6').hasMore).toBe(true)
    cache.clear(); expect(cache.page('6').messages).toEqual([])
    expect(danmakuHistorySchema.safeParse({ roomId: '6', before: -1 }).success).toBe(false)
    expect(danmakuHistorySchema.safeParse({ roomId: '6', url: 'https://evil.com' }).success).toBe(false)
  })
})
describe('断开接收不删除房间缓存', () => {
  it('暂停/收起的retain、stop、renderer刷新clear均保留；恢复历史不启动网络，返回再开仍接新消息且不接受旧订阅晚到', async () => {
    const callbacks: ((items: DanmakuContent[]) => void)[] = [], close = vi.fn()
    const provider = { connect: vi.fn(async (_roomId: string, _signal: AbortSignal, emit: (items: DanmakuContent[]) => void) => { callbacks.push(emit); return { close } }) }
    const service = new DanmakuService(provider)
    try {
      let id = service.start('6'); await Promise.resolve()
      callbacks[0]([text('第一条')]); service.stop(id)
      expect(close).toHaveBeenCalledTimes(1)
      expect(service.history('6').messages.map(message => message.text)).toEqual(['第一条'])
      expect(provider.connect).toHaveBeenCalledTimes(1)
      callbacks[0]([text('已结束订阅的晚到')])
      id = service.start('6'); await Promise.resolve()
      const restored = service.history('6')
      callbacks[1]([text('第二条')])
      expect(service.read(id, restored.cursor).messages.map(message => message.text)).toEqual(['第二条'])
      service.retain([])
      expect(service.history('6').messages).toHaveLength(2)
      id = service.start('6'); await Promise.resolve(); callbacks[2]([text('第三条')])
      service.clear()
      expect(service.history('6').messages.map(message => message.text)).toEqual(['第一条', '第二条', '第三条'])
      expect(close).toHaveBeenCalledTimes(3)
      const other = service.history('7')
      expect(other.messages).toEqual([])
    } finally { service.dispose() }
  })
  it('只有再次打开才清昨日，活跃read不触发午夜清理；另一次历史打开的清理让现有读取报告reset', async () => {
    let emit!: (items: DanmakuContent[]) => void
    const service = new DanmakuService({ connect: async (_id, _signal, messages) => { emit = messages; return { close() {} } } })
    try {
      const id = service.start('6'); await Promise.resolve(); emit([text('昨天')])
      vi.setSystemTime(new Date(2026, 5, 2, 0, 0, 5)); emit([text('今天')])
      expect(service.read(id, 0).messages.map(message => message.text)).toEqual(['昨天', '今天'])
      const restored = service.history('6')
      expect(restored.messages.map(message => message.text)).toEqual(['今天'])
      expect(service.read(id, restored.cursor).reset).toBe(true)
      expect(service.read(id, restored.cursor).reset).toBe(false)
      service.stop(id)
      expect(service.history('6').messages).toHaveLength(1)
    } finally { service.dispose() }
  })
})
