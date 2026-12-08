import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { DANMAKU_HISTORY_LIMIT, type DanmakuMessage } from '../src/shared/danmaku'
import { emptyDanmakuHistoryView, mergeDanmakuMessages, restoreDanmakuHistoryView } from '../src/renderer/src/danmaku-history-view'

beforeEach(() => { vi.useFakeTimers(); vi.setSystemTime(new Date(2026, 5, 1, 18, 30)) })
afterEach(() => vi.useRealTimers())
const message = (id: number, receivedAt = Date.now()): DanmakuMessage => ({ id, text: `弹幕${id}`, color: '#ffffff', receivedAt })
describe('重新打开弹幕不覆盖已展示记录', () => {
  it('同日重新恢复最近100条时保留已翻到的更早页、去重，保留已到最早处的分页状态', () => {
    const messages = Array.from({ length: 300 }, (_, index) => message(index + 1))
    const previous = { roomId: '6', day: '2026-06-01', cursor: 300, messages, hasEarlier: false }
    const next = restoreDanmakuHistoryView(previous, { day: '2026-06-01', cursor: 301, messages: [...messages.slice(-99), message(301)], hasMore: true })
    expect(next.messages.map(item => item.id)).toEqual(Array.from({ length: 301 }, (_, index) => index + 1))
    expect(next.hasEarlier).toBe(false)
    expect(next.cursor).toBe(301)
    expect(previous.messages).toHaveLength(300)
  })
  it('权威日期改变只去非今日记录，缓存中今日但不在最近100条内的已翻记录仍保留', () => {
    const yesterday = message(1), todayAt = new Date(2026, 5, 2, 0, 0, 5).getTime()
    vi.setSystemTime(todayAt)
    const previous = { roomId: '6', day: '2026-06-01', cursor: 3, hasEarlier: true, messages: [yesterday, message(2, todayAt), message(3, todayAt)] }
    const next = restoreDanmakuHistoryView(previous, { day: '2026-06-02', cursor: 4, messages: [message(4, todayAt)], hasMore: true })
    expect(next.messages.map(item => item.id)).toEqual([2, 3, 4])
    expect(next.day).toBe('2026-06-02')
    expect(next.hasEarlier).toBe(true)
  })
  it('真正的新进程序号回退时不混合旧进程相同id；第一次挂载只恢复一页', () => {
    const first = restoreDanmakuHistoryView(emptyDanmakuHistoryView('6'), { day: '2026-06-01', cursor: 150, messages: [message(150)], hasMore: true })
    expect(first.messages.map(item => item.id)).toEqual([150])
    const next = restoreDanmakuHistoryView(first, { day: '2026-06-01', cursor: 1, messages: [message(1)], hasMore: false })
    expect(next.messages.map(item => item.id)).toEqual([1])
    expect(next.hasEarlier).toBe(false)
  })
  it('合并只去重排序不回放，安全上限不因多次恢复增长', () => {
    const previous = Array.from({ length: DANMAKU_HISTORY_LIMIT }, (_, index) => message(index + 1))
    const next = mergeDanmakuMessages(previous, [message(DANMAKU_HISTORY_LIMIT), message(DANMAKU_HISTORY_LIMIT + 1)])
    expect(next).toHaveLength(DANMAKU_HISTORY_LIMIT)
    expect(next[0].id).toBe(2)
    expect(next.at(-1)!.id).toBe(DANMAKU_HISTORY_LIMIT + 1)
  })
})
