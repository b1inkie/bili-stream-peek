import type { RoomTile } from './contracts'

export type PlaybackPhase = 'loading' | 'playing' | 'paused' | 'error'

/** 只有正常播放时允许聚焦隐藏；加载、缓冲、暂停和失败都保留操作入口。 */
export function shouldKeepControlsVisible(phase: PlaybackPhase, paused: boolean, controlsOnFocus: boolean): boolean {
  return paused || phase !== 'playing' || !controlsOnFocus
}

/** 只恢复已有房间；缺少明确播放意图时保持暂停，不能因旧布局自动拉流。 */
export function restorePauseState(rooms: RoomTile[], saved?: Record<string, boolean>, current?: Record<string, boolean>): Record<string, boolean> {
  return Object.fromEntries(rooms.map(room => [room.id, room.cardClosed ? true : current?.[room.id] ?? saved?.[room.id] ?? true]))
}
