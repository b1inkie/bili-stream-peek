/// <reference types="vite/client" />
import { create } from 'zustand'
import type { Quality, RoomTile } from '../../shared/contracts'
import { addTile, arrangeTiles } from '../../shared/layout'
import type { RoomLiveStatus } from '../../shared/live-status'
import { reorderRooms, type DropEdge } from '../../shared/room-order'
import { defaultShortcuts, shortcutBindingSchema, type ShortcutBinding, type ShortcutSettings } from '../../shared/shortcuts'

export interface PlaybackStatus { phase: 'loading' | 'playing' | 'paused' | 'error'; quality?: string; error?: string }
interface BoardState {
  rooms: RoomTile[]
  paused: Record<string, boolean>
  playback: Record<string, PlaybackStatus>
  setPlayback: (id: string, value: PlaybackStatus) => void
  liveStatuses: Record<string, RoomLiveStatus>
  checkingStatus: Record<string, boolean>
  setLiveStatus: (id: string, value: RoomLiveStatus) => void
  setCheckingStatus: (id: string, value: boolean) => void
  loaded: boolean
  controlsOnFocus: boolean
  setControlsOnFocus: (value: boolean) => void
  shortcuts: ShortcutSettings
  setShortcut: (id: keyof ShortcutSettings, binding: ShortcutBinding) => void
  add: (id: string, width: number, quality: Quality) => void
  update: (id: string, patch: Partial<RoomTile>) => void
  remove: (id: string) => void
  arrange: (width: number) => void
  reorder: (sourceId: string, targetId: string, edge: DropEdge) => void
  pause: (id: string, value: boolean) => void
  pauseAll: (value: boolean) => void
}
export const useBoard = create<BoardState>((set) => ({
  rooms: [], paused: {}, playback: {}, liveStatuses: {}, checkingStatus: {}, loaded: false, controlsOnFocus: true,
  shortcuts: defaultShortcuts(),
  setShortcut: (id, binding) => {
    const checked = shortcutBindingSchema.parse(binding)
    set(state => ({ shortcuts: { ...state.shortcuts, [id]: checked } }))
  },
  setControlsOnFocus: controlsOnFocus => set({ controlsOnFocus }),
  setPlayback: (id, value) => set(state => state.rooms.some(room => room.id === id) ? { playback: { ...state.playback, [id]: value } } : state),
  setLiveStatus: (id, value) => set(state => {
    if (!state.rooms.some(room => room.id === id) || (state.liveStatuses[id]?.checkedAt ?? 0) > value.checkedAt) return state
    // 已有画面是更直接的开播证据，过时的查询不能把播放中标成未开播。
    const status = !state.paused[id] && state.playback[id]?.phase === 'playing' ? { ...value, state: 'live' as const } : value
    return { liveStatuses: { ...state.liveStatuses, [id]: status } }
  }),
  setCheckingStatus: (id, value) => set(state => {
    if (!state.rooms.some(room => room.id === id)) return state
    const checkingStatus = { ...state.checkingStatus }
    if (value) checkingStatus[id] = true
    else delete checkingStatus[id]
    return { checkingStatus }
  }),
  add: (id, width, quality) => set(state => ({ rooms: addTile(state.rooms, id, width, quality), paused: { ...state.paused, [id]: false } })),
  update: (id, patch) => set(state => ({ rooms: state.rooms.map(room => room.id === id ? { ...room, ...patch } : room) })),
  remove: id => set(state => {
    const paused = { ...state.paused }, playback = { ...state.playback }, liveStatuses = { ...state.liveStatuses }, checkingStatus = { ...state.checkingStatus }
    delete paused[id]; delete playback[id]; delete liveStatuses[id]; delete checkingStatus[id]
    return { rooms: state.rooms.filter(room => room.id !== id), paused, playback, liveStatuses, checkingStatus }
  }),
  arrange: width => set(state => ({ rooms: arrangeTiles(state.rooms, width) })),
  reorder: (sourceId, targetId, edge) => set(state => {
    const rooms = reorderRooms(state.rooms, sourceId, targetId, edge)
    return rooms === state.rooms ? state : { rooms }
  }),
  pause: (id, value) => set(state => ({ paused: { ...state.paused, [id]: value } })),
  pauseAll: value => set(state => ({ paused: Object.fromEntries(state.rooms.map(room => [room.id, value])) }))
}))

// 修改 store 模块时沿用当前用户状态，不让热更新重新创建未暂停的房间。
if (import.meta.hot) {
  const previous = import.meta.hot.data.board as Pick<BoardState, 'rooms' | 'paused' | 'playback' | 'loaded' | 'controlsOnFocus' | 'liveStatuses' | 'checkingStatus' | 'shortcuts'> | undefined
  if (previous) useBoard.setState(previous)
  import.meta.hot.dispose(data => {
    const { rooms, paused, playback, loaded, controlsOnFocus, liveStatuses, checkingStatus, shortcuts } = useBoard.getState()
    data.board = { rooms, paused, playback, loaded, controlsOnFocus, liveStatuses, checkingStatus, shortcuts }
  })
}
