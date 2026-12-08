import { create } from 'zustand'
import type { RoomEntryStatus } from '../../shared/room-entry'

export const useRoomEntries = create<{ entries: Record<string, RoomEntryStatus> }>(() => ({ entries: {} }))
let observers = 0, generation = 0, request = 0, timer: ReturnType<typeof setTimeout> | undefined
export async function refreshRoomEntries(): Promise<void> {
  if (typeof window.peek.roomEntry?.list !== 'function') return
  const revision = ++request
  const result = await window.peek.roomEntry.list()
  if (result.ok && revision === request) useRoomEntries.setState({ entries: Object.fromEntries(result.data.map(status => [status.roomId, status])) })
}
/** 所有卡片共用一条串行状态轮询，不连接媒体，不自动进房。 */
export function observeRoomEntries(): () => void {
  observers++
  if (observers === 1) {
    const run = ++generation
    const poll = async () => {
      try { await refreshRoomEntries() } catch { /* 暂时读取失败不伪造退出或进房成功。 */ }
      if (run === generation && observers) timer = setTimeout(() => { void poll() }, 1000)
    }
    void poll()
  }
  return () => { if (--observers === 0) { generation++; clearTimeout(timer) } }
}
