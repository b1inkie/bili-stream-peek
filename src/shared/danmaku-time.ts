import type { DanmakuMessage } from './danmaku'

/** 平台字段兼容Unix秒/毫秒；无效、明显过早或未来时间不冒充发送时间。 */
export function parseDanmakuTimestamp(value: unknown, now = Date.now()): number | undefined {
  if (typeof value !== 'number' && !(typeof value === 'string' && /^\d{10,13}$/.test(value))) return undefined
  const numeric = Number(value)
  const timestamp = numeric < 1e12 ? numeric * 1000 : numeric
  return Number.isSafeInteger(timestamp) && timestamp >= Date.UTC(2009, 0, 1) && timestamp <= now + 5 * 60 * 1000 ? timestamp : undefined
}

/** 缓存按本机日历日期划分，不按UTC日期或24小时滚动窗口。 */
export function danmakuDay(timestamp = Date.now()): string {
  const date = new Date(timestamp)
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`
}
export function danmakuMessageDay(message: Pick<DanmakuMessage, 'sentAt' | 'receivedAt'>, now = Date.now()): string {
  return danmakuDay(parseDanmakuTimestamp(message.sentAt, now) ?? message.receivedAt)
}

/** 按本机时区、24小时制显示；缺少平台时间时使用接收时间，不显示日期或秒。 */
export function formatDanmakuTime(message: Pick<DanmakuMessage, 'sentAt' | 'receivedAt'>): string {
  const timestamp = parseDanmakuTimestamp(message.sentAt) ?? message.receivedAt
  const date = new Date(timestamp)
  if (!Number.isFinite(date.getTime())) return '--:--'
  return `${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}`
}
