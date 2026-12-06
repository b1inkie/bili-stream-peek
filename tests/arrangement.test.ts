import { afterEach, describe, expect, it } from 'vitest'
import { mkdtemp, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { arrangementGapSchema, arrangementOptions } from '../src/shared/arrangement'
import { workspaceSchema } from '../src/shared/contracts'
import { arrangeTiles, newTile } from '../src/shared/layout'
import { layoutBounds, normalizeLayout, solveCollision, validLayout } from '../src/shared/collision-layout'
import { useBoard } from '../src/renderer/src/store'
import { WorkspaceStore } from '../src/main/storage'
import { TILE_BORDER } from '../src/shared/tile-geometry'

const rooms = Array.from({ length: 8 }, (_, index) => ({ ...newTile(String(index + 1), index, 1200), anchor: '主播', title: '标题', quality: 150 as const }))
afterEach(() => useBoard.setState({ rooms: [], paused: {}, playback: {}, liveStatuses: {}, checkingStatus: {}, loaded: false, avoidOverlap: false, arrangementGap: 8, geometryGesture: null, geometryPreview: null, viewport: { width: 1200, height: 700 } }))

describe('三档排列间距', () => {
  it('只接受三个明确预设，0不能被默认值替换', () => {
    expect(arrangementOptions).toEqual([{ gap: 0, label: '无缝贴合' }, { gap: 8, label: '紧凑间距' }, { gap: 20, label: '宽松间距' }])
    for (const { gap } of arrangementOptions) expect(arrangementGapSchema.parse(gap)).toBe(gap)
    for (const invalid of [-1, 4, 12, 30, '0', NaN, null]) expect(arrangementGapSchema.safeParse(invalid).success).toBe(false)
    expect(workspaceSchema.parse({ version: 1, rooms: [] }).arrangementGap).toBeUndefined()
    expect(workspaceSchema.parse({ version: 1, rooms: [], arrangementGap: 0 }).arrangementGap).toBe(0)
    expect(workspaceSchema.safeParse({ version: 1, rooms: [], arrangementGap: '0' }).success).toBe(false)
  })
  it('三种间距横纵一致，保持16:9、字段和顺序，最小窗口仍可排列', () => {
    for (const { gap } of arrangementOptions) for (const width of [320, 650, 960, 1400, 2200]) {
      const arranged = arrangeTiles(rooms, width, gap)
      for (let i = 0; i < arranged.length; i++) {
        const room = arranged[i]
        expect(room).toMatchObject({ id: rooms[i].id, anchor: '主播', title: '标题', quality: 150, volume: 0.5, muted: true })
        expect(Math.abs((room.height - 2 * TILE_BORDER) - (room.width - 2 * TILE_BORDER) * 9 / 16)).toBeLessThanOrEqual(0.5)
        const right = arranged.find(other => other.y === room.y && other.x > room.x)
        if (right) expect(right.x - room.x - room.width).toBe(gap)
        const below = arranged.find(other => other.y > room.y)
        if (below) expect(below.y - room.y - room.height).toBe(gap)
      }
      expect(validLayout(arranged, layoutBounds(arranged, { width, height: 700 }), gap)).toBe(true)
    }
  })
  it('无缝布局在启用防重叠、改变视口、新增或推挤后不被8px规则误判', () => {
    useBoard.setState({ rooms, paused: { '1': true }, loaded: true, avoidOverlap: true, arrangementGap: 8 })
    useBoard.getState().arrange(1200, 0)
    let state = useBoard.getState()
    expect(state.arrangementGap).toBe(0)
    expect(state.rooms[1].x - state.rooms[0].x - state.rooms[0].width).toBe(0)
    const original = state.rooms
    state.setAvoidOverlap(false); state.setAvoidOverlap(true)
    state = useBoard.getState()
    expect(state.rooms).toBe(original)
    state.setViewport({ width: 1200, height: 720 })
    expect(useBoard.getState().rooms).toBe(original)
    state.beginGeometry('1', 'drag')
    expect(useBoard.getState().geometryGesture!.gap).toBe(0)
    state.previewGeometry('1', { ...state.rooms[0], x: state.rooms[0].x + 10 })
    expect(validLayout(useBoard.getState().geometryPreview!, useBoard.getState().geometryGesture!.bounds, 0)).toBe(true)
    state.endGeometry('1')
    state.add('9', 1200, 'preview')
    state = useBoard.getState()
    expect(validLayout(state.rooms, layoutBounds(state.rooms, state.viewport), 0)).toBe(true)
  })
  it('选择只修改几何和间距，暂停/媒体状态/房间顺序保持，重复排列确定且取消临时手势', () => {
    useBoard.setState({ rooms, paused: { '1': true, '2': false }, playback: { '1': { phase: 'paused' }, '2': { phase: 'playing' } }, loaded: true, avoidOverlap: true, arrangementGap: 8 })
    const before = useBoard.getState()
    before.beginGeometry('1', 'right')
    for (const { gap } of arrangementOptions) {
      useBoard.getState().arrange(1200, gap)
      const state = useBoard.getState()
      expect(state.arrangementGap).toBe(gap)
      expect(state.rooms.map(room => room.id)).toEqual(rooms.map(room => room.id))
      expect(state.paused).toBe(before.paused)
      expect(state.playback).toBe(before.playback)
      expect(state.geometryGesture).toBeNull(); expect(state.geometryPreview).toBeNull()
      expect(validLayout(state.rooms, layoutBounds(state.rooms, state.viewport), gap)).toBe(true)
      const first = state.rooms
      state.arrange(1200)
      expect(useBoard.getState().rooms).toEqual(first)
    }
  })
  it('0间距在保存重开后保留，并按同一间距恢复布局', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'peek-arrangement-'))
    try {
      const file = join(directory, 'workspace.json'), store = new WorkspaceStore(file)
      const arranged = arrangeTiles(rooms, 1200, 0)
      await store.save({ version: 1, rooms: arranged, paused: { '1': true }, avoidOverlap: true, arrangementGap: 0 })
      const saved = await new WorkspaceStore(file).load()
      expect(saved.arrangementGap).toBe(0)
      expect(saved.paused).toEqual({ '1': true })
      expect(normalizeLayout(saved.rooms, { width: 1200, height: 700 }, saved.arrangementGap).rooms).toBe(saved.rooms)
    } finally { await rm(directory, { recursive: true }) }
  })
  it('同一组贴合卡片可以连续推移且保持0间隙，宽松档保留20px的碰撞间隔', () => {
    for (const gap of [0, 20] as const) {
      const first = { ...rooms[0], x: 16, y: 16, width: 300, height: 169 }
      const second = { ...rooms[1], x: first.x + first.width + gap }
      const snapshot = [first, { ...second, y: 16, width: 300, height: 169 }]
      const bounds = { width: 1200, height: 700 }
      const result = solveCollision(snapshot, first.id, { ...first, x: 80 }, bounds, 'drag', gap)
      expect(validLayout(result.rooms, bounds, gap)).toBe(true)
      expect(result.rooms[1].x - result.rooms[0].x - result.rooms[0].width).toBeCloseTo(gap)
    }
  })
})
