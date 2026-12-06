/// <reference path="./env.d.ts" />
import type { Result } from '../../shared/contracts'
import type { RoomLiveStatus } from '../../shared/live-status'
import { useBoard } from './store'

type QueryStatus = (id: string) => Promise<Result<RoomLiveStatus>>

/** 只更新开播状态；不调用 resolveRoom，也不改暂停、房间或播放器状态。 */
export async function queryRoomStatuses(ids: string[], query: QueryStatus = id => window.peek.checkRoomStatus(id)): Promise<{ checked: number; started: number; failed: number }> {
  const pending = [...new Set(ids)]
  const summary = { checked: 0, started: 0, failed: 0 }
  let cursor = 0
  await Promise.all(Array.from({ length: Math.min(3, pending.length) }, async () => {
    while (cursor < pending.length) {
      const id = pending[cursor++]
      const before = useBoard.getState()
      if (!before.rooms.some(room => room.id === id) || before.checkingStatus[id]) continue
      if (!before.paused[id] && before.playback[id]?.phase === 'playing') continue
      before.setCheckingStatus(id, true)
      const checkedAt = Date.now()
      try {
        const result = await query(id)
        if (!result.ok) { summary.failed++; continue }
        useBoard.getState().setLiveStatus(id, { ...result.data, checkedAt })
        summary.checked++
        if (before.liveStatuses[id]?.state === 'offline' && result.data.state === 'live') summary.started++
      } catch { summary.failed++ }
      finally { useBoard.getState().setCheckingStatus(id, false) }
    }
  }))
  return summary
}

export function refreshOfflineRooms(query?: QueryStatus): Promise<{ checked: number; started: number; failed: number }> {
  const state = useBoard.getState()
  const offline = state.rooms.filter(room => state.liveStatuses[room.id]?.state === 'offline').map(room => room.id)
  return queryRoomStatuses(offline, query)
}
