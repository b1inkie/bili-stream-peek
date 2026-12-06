import type { PlaybackPhase } from './playback-state'

export type LiveState = 'offline' | 'live' | 'unknown'
export interface RoomLiveStatus { state: LiveState; checkedAt: number }
export type SidebarStatus = 'offline' | 'live' | 'playing' | 'unknown'

export function parseLiveState(value: unknown): LiveState {
  if (value === 1) return 'live'
  // 轮播不是主播开播，当前播放器也不支持轮播。
  if (value === 0 || value === 2) return 'offline'
  return 'unknown'
}

export function sidebarStatus(state: LiveState | undefined, phase: PlaybackPhase | undefined, paused: boolean): SidebarStatus {
  if (!paused && phase === 'playing') return 'playing'
  return state || 'unknown'
}

export const sidebarStatusLabel: Record<SidebarStatus, string> = {
  offline: '未开播', live: '已开播，未播放', playing: 'Peek · 外部预览', unknown: '开播状态待查询'
}
