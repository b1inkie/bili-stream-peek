import type { PlaybackPhase } from './playback-state'

export type LiveState = 'offline' | 'live' | 'unknown'
export interface RoomLiveStatus { state: LiveState; checkedAt: number }
export type RoomPresenceStatus = 'entered' | 'entered-playing' | 'entered-paused'
export type SidebarStatus = 'offline' | 'live' | 'playing' | 'unknown' | RoomPresenceStatus

/** 进房在线状态与播放分离；加载/缓冲/错误不能冒充正在观看，也不能当成用户主动暂停。 */
export function roomPresenceStatus(phase: PlaybackPhase | undefined, paused: boolean): RoomPresenceStatus {
  if (paused || phase === 'paused') return 'entered-paused'
  return phase === 'playing' ? 'entered-playing' : 'entered'
}

export function parseLiveState(value: unknown): LiveState {
  if (value === 1) return 'live'
  // 轮播不是主播开播，当前播放器也不支持轮播。
  if (value === 0 || value === 2) return 'offline'
  return 'unknown'
}

export function sidebarStatus(state: LiveState | undefined, phase: PlaybackPhase | undefined, paused: boolean, entryPhase?: 'entering' | 'entered'): SidebarStatus {
  if (entryPhase === 'entered') return roomPresenceStatus(phase, paused)
  if (!paused && phase === 'playing') return 'playing'
  return state || 'unknown'
}

export const sidebarStatusLabel: Record<SidebarStatus, string> = {
  offline: '未开播', live: '已开播，未播放', playing: 'Peek · 外部预览', unknown: '开播状态待查询',
  entered: '已进入直播间，暂未播放', 'entered-playing': '已进入直播间 · 正在观看', 'entered-paused': '已进入直播间 · 已暂停，陪伴中'
}
