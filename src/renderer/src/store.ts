/// <reference types="vite/client" />
import { create } from 'zustand'
import { qualityPreferenceSchema, type Quality, type QualityPreference, type RoomTile } from '../../shared/contracts'
import { addTile, arrangeTiles } from '../../shared/layout'
import type { RoomLiveStatus } from '../../shared/live-status'
import { reorderRooms, type DropEdge } from '../../shared/room-order'
import { defaultShortcuts, resolveShortcutSettings, shortcutBindingSchema, shortcutConflict, type ShortcutBinding, type ShortcutSettings } from '../../shared/shortcuts'
import { applyLayoutGeometry, normalizeLayout, placeAddedTile, resizePushDirection, solveCollision, type CanvasBounds, type Geometry, type GeometryIntent, type PushDirection } from '../../shared/collision-layout'
import { arrangementGapSchema, type ArrangementGap } from '../../shared/arrangement'
import { normalizeVisibleLayout, visibleCards } from '../../shared/card-visibility'
import { danmakuStyleSchema, type DanmakuStyle } from '../../shared/danmaku-preferences'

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
  avoidOverlap: boolean
  arrangementGap: ArrangementGap
  danmakuStyle: DanmakuStyle
  setDanmakuStyle: (value: DanmakuStyle) => void
  defaultQuality: QualityPreference
  setDefaultQuality: (value: QualityPreference) => void
  sidebarOpen: boolean
  setSidebarOpen: (value: boolean) => void
  viewport: CanvasBounds
  geometryGesture: { id: string; intent: GeometryIntent; snapshot: RoomTile[]; bounds: CanvasBounds; gap: ArrangementGap; pushDirection?: PushDirection } | null
  geometryPreview: RoomTile[] | null
  setAvoidOverlap: (value: boolean) => void
  setViewport: (bounds: CanvasBounds) => void
  beginGeometry: (id: string, intent: GeometryIntent) => boolean
  previewGeometry: (id: string, desired: Geometry) => void
  endGeometry: (id: string) => void
  cancelGeometry: () => void
  shortcuts: ShortcutSettings
  setShortcut: (id: keyof ShortcutSettings, binding: ShortcutBinding) => void
  add: (id: string, width: number, quality: Quality) => void
  update: (id: string, patch: Partial<RoomTile>) => void
  soloAudio: (id: string) => void
  remove: (id: string) => void
  closeCard: (id: string) => void
  openCard: (id: string) => void
  arrange: (width: number, gap?: ArrangementGap) => void
  reorder: (sourceId: string, targetId: string, edge: DropEdge) => void
  pause: (id: string, value: boolean) => void
  togglePlayback: (id: string) => void
  pauseAll: (value: boolean) => void
}
export const useBoard = create<BoardState>((set) => ({
  rooms: [], paused: {}, playback: {}, liveStatuses: {}, checkingStatus: {}, loaded: false, controlsOnFocus: true,
  shortcuts: defaultShortcuts(),
  avoidOverlap: false, arrangementGap: 8, viewport: { width: 1200, height: 620 }, geometryGesture: null, geometryPreview: null,
  danmakuStyle: 'comments',
  setDanmakuStyle: value => set({ danmakuStyle: danmakuStyleSchema.parse(value) }),
  defaultQuality: 'preview', setDefaultQuality: value => set({ defaultQuality: qualityPreferenceSchema.parse(value) }),
  sidebarOpen: true, setSidebarOpen: sidebarOpen => set({ sidebarOpen }),
  setAvoidOverlap: avoidOverlap => set(state => ({
    avoidOverlap, geometryGesture: null, geometryPreview: null,
    ...(avoidOverlap ? { rooms: normalizeVisibleLayout(state.rooms, state.viewport, state.arrangementGap).rooms } : {})
  })),
  setViewport: viewport => set(state => {
    if (state.viewport.width === viewport.width && state.viewport.height === viewport.height) return state
    // ResizeObserver也会报告滚动条引起的clientWidth/Height变化；操作中只记下新视口，不撤销预览。
    // 真实窗口/侧栏尺寸变化同样延后到松手处理，按下时的边界仍保持固定。
    if (state.geometryGesture) return { viewport }
    return { viewport, ...(state.avoidOverlap && state.loaded ? { rooms: normalizeVisibleLayout(state.rooms, viewport, state.arrangementGap).rooms } : {}) }
  }),
  beginGeometry: (id, intent) => {
    const state = useBoard.getState()
    if (!state.avoidOverlap || state.geometryGesture || !state.rooms.some(room => room.id === id && !room.cardClosed)) return false
    const normalized = normalizeLayout(visibleCards(state.rooms), state.viewport, state.arrangementGap)
    set({ rooms: applyLayoutGeometry(state.rooms, normalized.rooms), geometryGesture: { id, intent, snapshot: normalized.rooms, bounds: normalized.bounds, gap: state.arrangementGap }, geometryPreview: null })
    return true
  },
  previewGeometry: (id, desired) => set(state => {
    const gesture = state.geometryGesture
    if (!gesture || gesture.id !== id) return state
    const start = gesture.snapshot.find(room => room.id === id)!
    const pushDirection = resizePushDirection(start, desired, gesture.intent, gesture.pushDirection)
    if (gesture.intent !== 'drag' && !pushDirection) return state
    return {
      geometryGesture: pushDirection === gesture.pushDirection ? gesture : { ...gesture, pushDirection },
      geometryPreview: solveCollision(gesture.snapshot, id, desired, gesture.bounds, gesture.intent, gesture.gap, pushDirection).rooms
    }
  }),
  endGeometry: id => set(state => {
    if (state.geometryGesture?.id !== id) return state
    const committed = state.geometryPreview ? applyLayoutGeometry(state.rooms, state.geometryPreview) : state.rooms
    return {
      rooms: state.avoidOverlap ? normalizeVisibleLayout(committed, state.viewport, state.arrangementGap).rooms : committed,
      geometryGesture: null, geometryPreview: null
    }
  }),
  cancelGeometry: () => set(state => ({
    rooms: state.geometryGesture && state.avoidOverlap ? normalizeVisibleLayout(state.rooms, state.viewport, state.arrangementGap).rooms : state.rooms,
    geometryGesture: null, geometryPreview: null
  })),
  setShortcut: (id, binding) => {
    const checked = shortcutBindingSchema.parse(binding)
    set(state => {
      const shortcuts = resolveShortcutSettings(state.shortcuts)
      const problem = shortcutConflict(id, checked, shortcuts)
      if (problem) throw new Error(problem)
      return { shortcuts: { ...shortcuts, [id]: checked } }
    })
  },
  setControlsOnFocus: controlsOnFocus => set({ controlsOnFocus }),
  setPlayback: (id, value) => set(state => state.rooms.some(room => room.id === id && !room.cardClosed) ? { playback: { ...state.playback, [id]: value } } : state),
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
  add: (id, width, quality) => set(state => {
    const rooms = addTile(state.rooms, id, width, quality)
    const geometry = state.avoidOverlap ? placeAddedTile(visibleCards(state.rooms), rooms.at(-1)!, state.viewport, state.arrangementGap) : []
    return { rooms: state.avoidOverlap ? applyLayoutGeometry(rooms, geometry) : rooms, paused: { ...state.paused, [id]: false }, geometryGesture: null, geometryPreview: null }
  }),
  update: (id, patch) => set(state => {
    const rooms = state.rooms.map(room => room.id === id ? { ...room, ...patch } : room)
    const geometryChanged = ['x', 'y', 'width', 'height'].some(key => key in patch)
    if (!state.avoidOverlap || !geometryChanged || rooms.find(room => room.id === id)?.cardClosed) return { rooms }
    const normalized = normalizeLayout(visibleCards(state.rooms), state.viewport, state.arrangementGap)
    const active = rooms.find(room => room.id === id)
    if (!active) return state
    const intent: GeometryIntent = 'width' in patch || 'height' in patch ? 'bottomRight' : 'drag'
    const result = solveCollision(normalized.rooms, id, active, normalized.bounds, intent, state.arrangementGap)
    return { rooms: applyLayoutGeometry(rooms, result.rooms), geometryGesture: null, geometryPreview: null }
  }),
  soloAudio: id => set(state => {
    if (!state.rooms.some(room => room.id === id && !room.cardClosed)) return state
    const rooms = state.rooms.map(room => {
      const muted = room.id !== id
      return room.muted === muted ? room : { ...room, muted }
    })
    return rooms.every((room, index) => room === state.rooms[index]) ? state : { rooms }
  }),
  closeCard: id => set(state => {
    const room = state.rooms.find(room => room.id === id)
    if (!room || room.cardClosed) return state
    return {
      rooms: state.rooms.map(room => room.id === id ? { ...room, cardClosed: true } : room),
      paused: { ...state.paused, [id]: true },
      playback: { ...state.playback, [id]: { ...state.playback[id], phase: 'paused', error: undefined } },
      geometryGesture: null, geometryPreview: null
    }
  }),
  openCard: id => set(state => {
    const room = state.rooms.find(room => room.id === id)
    if (!room?.cardClosed) return state
    const reopened = { ...room, cardClosed: false }
    const rooms = state.rooms.map(room => room.id === id ? reopened : room)
    const geometry = state.avoidOverlap ? placeAddedTile(visibleCards(state.rooms), reopened, state.viewport, state.arrangementGap) : []
    return { rooms: state.avoidOverlap ? applyLayoutGeometry(rooms, geometry) : rooms, paused: { ...state.paused, [id]: true }, geometryGesture: null, geometryPreview: null }
  }),
  remove: id => set(state => {
    const paused = { ...state.paused }, playback = { ...state.playback }, liveStatuses = { ...state.liveStatuses }, checkingStatus = { ...state.checkingStatus }
    delete paused[id]; delete playback[id]; delete liveStatuses[id]; delete checkingStatus[id]
    return { rooms: state.rooms.filter(room => room.id !== id), paused, playback, liveStatuses, checkingStatus, geometryGesture: null, geometryPreview: null }
  }),
  arrange: (width, selectedGap) => set(state => {
    const arrangementGap = arrangementGapSchema.parse(selectedGap ?? state.arrangementGap)
    const arranged = arrangeTiles(visibleCards(state.rooms), width, arrangementGap)
    const geometry = state.avoidOverlap ? normalizeLayout(arranged, { ...state.viewport, width }, arrangementGap).rooms : arranged
    return { rooms: applyLayoutGeometry(state.rooms, geometry), arrangementGap, geometryGesture: null, geometryPreview: null }
  }),
  reorder: (sourceId, targetId, edge) => set(state => {
    const rooms = reorderRooms(state.rooms, sourceId, targetId, edge)
    return rooms === state.rooms ? state : { rooms }
  }),
  pause: (id, value) => set(state => {
    const room = state.rooms.find(room => room.id === id)
    return !room || (room.cardClosed && !value) ? state : { paused: { ...state.paused, [id]: value } }
  }),
  togglePlayback: id => set(state => {
    if (!state.loaded || !state.rooms.some(room => room.id === id && !room.cardClosed)) return state
    return { paused: { ...state.paused, [id]: !(state.paused[id] ?? true) } }
  }),
  pauseAll: value => set(state => ({ paused: Object.fromEntries(state.rooms.map(room => [room.id, room.cardClosed ? true : value])) }))
}))

// 修改 store 模块时沿用当前用户状态，不让热更新重新创建未暂停的房间。
if (import.meta.hot) {
  const previous = import.meta.hot.data.board as Pick<BoardState, 'rooms' | 'paused' | 'playback' | 'loaded' | 'controlsOnFocus' | 'liveStatuses' | 'checkingStatus' | 'shortcuts' | 'avoidOverlap' | 'viewport' | 'arrangementGap' | 'danmakuStyle' | 'defaultQuality' | 'sidebarOpen'> | undefined
  if (previous) useBoard.setState({ ...previous, avoidOverlap: previous.avoidOverlap ?? false, arrangementGap: previous.arrangementGap ?? 8, shortcuts: resolveShortcutSettings(previous.shortcuts), danmakuStyle: previous.danmakuStyle ?? 'comments', defaultQuality: previous.defaultQuality ?? 'preview', sidebarOpen: previous.sidebarOpen ?? true })
  import.meta.hot.dispose(data => {
    const { rooms, paused, playback, loaded, controlsOnFocus, liveStatuses, checkingStatus, shortcuts, avoidOverlap, viewport, arrangementGap, danmakuStyle, defaultQuality, sidebarOpen } = useBoard.getState()
    data.board = { rooms, paused, playback, loaded, controlsOnFocus, liveStatuses, checkingStatus, shortcuts, avoidOverlap, viewport, arrangementGap, danmakuStyle, defaultQuality, sidebarOpen }
  })
}
