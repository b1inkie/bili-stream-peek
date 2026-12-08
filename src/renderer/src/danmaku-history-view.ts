import { DANMAKU_HISTORY_LIMIT, type DanmakuHistory, type DanmakuMessage } from '../../shared/danmaku'
import { danmakuMessageDay } from '../../shared/danmaku-time'

export interface DanmakuHistoryView { roomId: string; day?: string; messages: DanmakuMessage[]; cursor: number; hasEarlier: boolean }
export function emptyDanmakuHistoryView(roomId: string): DanmakuHistoryView {
  return { roomId, messages: [], cursor: 0, hasEarlier: false }
}
export function mergeDanmakuMessages(previous: DanmakuMessage[], incoming: DanmakuMessage[]): DanmakuMessage[] {
  return [...new Map([...previous, ...incoming].map(message => [message.id, message])).values()].sort((a, b) => a.id - b.id).slice(-DANMAKU_HISTORY_LIMIT)
}
/** 重新接收不是重新进入历史：同日合并已显示/翻到的页，仅权威日期变化才移除非今日记录。 */
export function restoreDanmakuHistoryView(previous: DanmakuHistoryView, history: DanmakuHistory): DanmakuHistoryView {
  const sameDay = previous.day === history.day
  const sameSequence = history.cursor >= previous.cursor
  const retained = !sameSequence ? [] : sameDay ? previous.messages : previous.messages.filter(message => danmakuMessageDay(message) === history.day)
  const retainedFirst = retained[0]?.id, restoredFirst = history.messages[0]?.id
  const keepPaging = sameDay && sameSequence && retainedFirst !== undefined && restoredFirst !== undefined && retainedFirst <= restoredFirst
  return {
    roomId: previous.roomId, day: history.day, cursor: history.cursor,
    messages: mergeDanmakuMessages(retained, history.messages),
    hasEarlier: keepPaging ? previous.hasEarlier : history.hasMore
  }
}
