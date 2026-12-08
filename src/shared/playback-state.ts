import type { RoomTile } from './contracts'

export type PlaybackPhase = 'loading' | 'playing' | 'paused' | 'error'

/** 只有正常播放时允许聚焦隐藏；加载、缓冲、暂停和失败都保留操作入口。 */
export function shouldKeepControlsVisible(phase: PlaybackPhase, paused: boolean, controlsOnFocus: boolean): boolean {
  return paused || phase !== 'playing' || !controlsOnFocus
}

/** 冷启动或整页刷新只恢复房间，不恢复播放；旧磁盘/sessionStorage中的false也不能触发取流。 */
export function restorePauseState(rooms: RoomTile[]): Record<string, boolean> {
  return Object.fromEntries(rooms.map(room => [room.id, true]))
}
