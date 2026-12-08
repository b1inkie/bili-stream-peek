import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { formatDanmakuTime, parseDanmakuTimestamp } from '../src/shared/danmaku-time'

beforeEach(() => { vi.useFakeTimers(); vi.setSystemTime(new Date(2026, 5, 1, 18, 30)) })
afterEach(() => vi.useRealTimers())
describe('弹幕时间解析和列表时分显示', () => {
  it('平台Unix秒或毫秒及其数字字符串统一为毫秒', () => {
    const timestamp = new Date(2026, 5, 1, 9, 7).getTime()
    for (const input of [timestamp, String(timestamp), timestamp / 1000, String(timestamp / 1000)]) expect(parseDanmakuTimestamp(input)).toBe(timestamp)
    expect(parseDanmakuTimestamp(timestamp + 123)).toBe(timestamp + 123)
  })
  it('无效/负数/小数/过早/明显未来字段被忽略，不把任意文本或对象当时间', () => {
    for (const input of [undefined, null, false, {}, [], '', '2026-06-01', ' 1780000000 ', 'not-a-time', 0, -1, NaN, Infinity, 123, Date.UTC(2008, 0, 1), Date.now() + 301000, 1780000000123.5]) {
      expect(parseDanmakuTimestamp(input)).toBeUndefined()
    }
  })
  it('列表优先发送时间、缺失时回退接收时间，24小时本地时分补零且不显示日期或秒', () => {
    const sentAt = new Date(2026, 5, 1, 9, 7, 42).getTime(), receivedAt = new Date(2026, 5, 1, 10, 25, 59).getTime()
    expect(formatDanmakuTime({ sentAt, receivedAt })).toBe('09:07')
    expect(formatDanmakuTime({ receivedAt })).toBe('10:25')
    expect(formatDanmakuTime({ sentAt: NaN, receivedAt })).toBe('10:25')
    expect(formatDanmakuTime({ receivedAt: new Date(2026, 5, 1, 0, 0).getTime() })).toBe('00:00')
    expect(formatDanmakuTime({ receivedAt: new Date(2026, 4, 31, 23, 59).getTime() })).toBe('23:59')
    expect(formatDanmakuTime({ receivedAt: NaN })).toBe('--:--')
  })
})
