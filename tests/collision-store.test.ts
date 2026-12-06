import { beforeEach, afterEach, describe, expect, it } from 'vitest'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { useBoard } from '../src/renderer/src/store'
import { newTile } from '../src/shared/layout'
import { layoutBounds, validLayout } from '../src/shared/collision-layout'
import { workspaceSchema } from '../src/shared/contracts'
import { WorkspaceStore } from '../src/main/storage'
const rooms = [newTile('6', 0, 1200), newTile('7', 1, 1200)]
function reset() { useBoard.setState({ rooms: [], paused: {}, playback: {}, liveStatuses: {}, checkingStatus: {}, loaded: false, avoidOverlap: false, arrangementGap: 8, geometryGesture: null, geometryPreview: null, viewport: { width: 1200, height: 700 } }) }
beforeEach(reset); afterEach(reset)
function setup() {
  useBoard.setState({ rooms, paused: { '6': true, '7': true }, playback: { '6': { phase: 'paused' }, '7': { phase: 'paused' } }, loaded: true })
  useBoard.getState().setAvoidOverlap(true)
}
describe('避免重叠设置和事务', () => {
  it('旧配置默认关闭，布尔值可保存重开，开关只改几何不改播放/暂停/侧栏顺序', async () => {
    expect(workspaceSchema.parse({ version: 1, rooms }).avoidOverlap).toBeUndefined()
    expect(workspaceSchema.safeParse({ version: 1, rooms, avoidOverlap: 'true' }).success).toBe(false)
    useBoard.setState({ rooms: [rooms[0], { ...rooms[1], x: 24 }], paused: { '6': true, '7': false }, playback: { '7': { phase: 'playing' } }, loaded: true })
    const before = useBoard.getState()
    useBoard.getState().setAvoidOverlap(true)
    const after = useBoard.getState()
    expect(validLayout(after.rooms, layoutBounds(after.rooms, after.viewport))).toBe(true)
    expect(after.paused).toBe(before.paused); expect(after.playback).toBe(before.playback)
    expect(after.rooms.map(room => room.id)).toEqual(before.rooms.map(room => room.id))
    const directory = await mkdtemp(join(tmpdir(), 'peek-collision-'))
    try {
      const store = new WorkspaceStore(join(directory, 'workspace.json'))
      await store.save({ version: 1, rooms: after.rooms, paused: after.paused, avoidOverlap: true })
      expect((await store.load()).avoidOverlap).toBe(true)
    } finally { await rm(directory, { recursive: true }) }
    const arranged = after.rooms
    after.setAvoidOverlap(false)
    expect(useBoard.getState().rooms).toBe(arranged)
  })
  it('实时预览不写rooms，取消还原；松手只提交几何，保存不包含预览态', () => {
    setup()
    const initial = useBoard.getState()
    expect(initial.beginGeometry('6', 'drag')).toBe(true)
    initial.previewGeometry('6', { ...initial.rooms[0], x: 170 })
    expect(useBoard.getState().rooms).toBe(initial.rooms)
    expect(useBoard.getState().geometryPreview![1].x).toBeGreaterThan(initial.rooms[1].x)
    initial.cancelGeometry()
    expect(useBoard.getState().geometryPreview).toBeNull()
    expect(useBoard.getState().rooms).toBe(initial.rooms)
    initial.beginGeometry('6', 'drag')
    initial.previewGeometry('6', { ...initial.rooms[0], x: 170 })
    initial.update('7', { anchor: '新昵称', volume: 0.8, quality: 150 })
    initial.endGeometry('6')
    const final = useBoard.getState()
    expect(final.geometryGesture).toBeNull(); expect(final.geometryPreview).toBeNull()
    expect(final.rooms[1]).toMatchObject({ anchor: '新昵称', volume: 0.8, quality: 150 })
    expect(final.paused).toBe(initial.paused); expect(final.playback).toBe(initial.playback)
    expect(validLayout(final.rooms, layoutBounds(final.rooms, final.viewport))).toBe(true)
  })
  it('操作边界在一次手势中固定，回拖恢复邻居，满边时限制主动操作', () => {
    setup(); useBoard.getState().setViewport({ width: 1000, height: 700 })
    const state = useBoard.getState()
    state.beginGeometry('6', 'right')
    const bounds = useBoard.getState().geometryGesture!.bounds
    state.previewGeometry('6', { ...state.rooms[0], width: 900 })
    expect(useBoard.getState().geometryGesture!.bounds).toBe(bounds)
    expect(useBoard.getState().geometryPreview![0].width).toBeLessThan(900)
    state.previewGeometry('6', state.rooms[0])
    expect(useBoard.getState().geometryPreview).toEqual(state.rooms)
  })
  it('新增找空位，移除/排列明确取消手势，视口变化延后到松手处理，放大入口也不能重叠', () => {
    setup(); const first = useBoard.getState().rooms
    useBoard.getState().add('8', 1200, 'preview')
    let state = useBoard.getState()
    expect(state.rooms[0]).toBe(first[0]); expect(state.rooms[1]).toBe(first[1])
    expect(validLayout(state.rooms, layoutBounds(state.rooms, state.viewport))).toBe(true)
    state.update('6', { width: 680, height: 383 })
    state = useBoard.getState()
    expect(validLayout(state.rooms, layoutBounds(state.rooms, state.viewport))).toBe(true)
    state.beginGeometry('6', 'drag'); state.setViewport({ width: 650, height: 500 })
    state = useBoard.getState()
    expect(state.geometryGesture).not.toBeNull()
    expect(state.geometryGesture!.bounds.width).not.toBe(650)
    state.endGeometry('6')
    state = useBoard.getState()
    expect(state.geometryGesture).toBeNull()
    expect(validLayout(state.rooms, layoutBounds(state.rooms, state.viewport))).toBe(true)
    state.beginGeometry('6', 'drag'); state.remove('7')
    expect(useBoard.getState().geometryGesture).toBeNull()
    state.arrange(650)
    expect(validLayout(useBoard.getState().rooms, layoutBounds(useBoard.getState().rooms, useBoard.getState().viewport))).toBe(true)
  })
  it('滚动条变化反复触发ResizeObserver也不能清掉进行中的缩放预览', () => {
    setup()
    const initial = useBoard.getState()
    initial.beginGeometry('6', 'bottomRight')
    initial.previewGeometry('6', { ...initial.rooms[0], width: 490, height: 250 })
    const preview = useBoard.getState().geometryPreview
    const gesture = useBoard.getState().geometryGesture
    for (const viewport of [{ width: 1192, height: 700 }, { width: 1200, height: 692 }, { width: 1192, height: 692 }, { width: 1200, height: 700 }]) {
      initial.setViewport(viewport)
      expect(useBoard.getState().geometryGesture).toBe(gesture)
      expect(useBoard.getState().geometryPreview).toBe(preview)
      expect(useBoard.getState().rooms).toBe(initial.rooms)
    }
    initial.previewGeometry('6', { ...initial.rooms[0], width: 491, height: 251 })
    initial.endGeometry('6')
    const committed = useBoard.getState()
    expect(committed.rooms[0].width).toBe(491)
    expect(committed.rooms[0].height).toBe(251)
    expect(committed.paused).toBe(initial.paused)
    expect(committed.playback).toBe(initial.playback)
  })
  it('真实视口缩窄也只在松手后整理，取消时保持原始几何且仍满足新边界', () => {
    setup()
    const initial = useBoard.getState()
    initial.beginGeometry('6', 'right')
    initial.previewGeometry('6', { ...initial.rooms[0], width: 600 })
    const bounds = useBoard.getState().geometryGesture!.bounds
    const preview = useBoard.getState().geometryPreview
    initial.setViewport({ width: 650, height: 500 })
    expect(useBoard.getState().geometryGesture!.bounds).toBe(bounds)
    expect(useBoard.getState().geometryPreview).toBe(preview)
    initial.endGeometry('6')
    expect(validLayout(useBoard.getState().rooms, layoutBounds(useBoard.getState().rooms, useBoard.getState().viewport))).toBe(true)
    expect(useBoard.getState().rooms[0].width).toBe(600)
    const beforeCancel = useBoard.getState().rooms
    initial.beginGeometry('6', 'right')
    initial.previewGeometry('6', { ...beforeCancel[0], width: 500 })
    initial.setViewport({ width: 1000, height: 700 })
    initial.cancelGeometry()
    expect(useBoard.getState().rooms).toBe(beforeCancel)
    expect(useBoard.getState().geometryGesture).toBeNull()
    expect(useBoard.getState().paused).toBe(initial.paused)
  })
  it('拖角横纵差异只有1px时不反复改变推挤轴，回拖不重置已锁定轴', () => {
    const compact = [{ ...newTile('6', 0, 1200), x: 16, y: 16, width: 300, height: 170 }, { ...newTile('7', 1, 1200), x: 324, y: 16, width: 300, height: 170 }]
    useBoard.setState({ rooms: compact, loaded: true, avoidOverlap: true })
    useBoard.getState().beginGeometry('6', 'bottomRight')
    for (const [dx, dy] of [[80, 79], [79, 80], [81, 80], [80, 81]]) {
      useBoard.getState().previewGeometry('6', { ...compact[0], width: 300 + dx, height: 170 + dy })
      expect(useBoard.getState().geometryGesture!.pushDirection).toBe('right')
      expect(useBoard.getState().geometryPreview![1].y).toBe(16)
      expect(useBoard.getState().geometryPreview![1].x).toBe(324 + dx)
    }
    useBoard.getState().previewGeometry('6', compact[0])
    expect(useBoard.getState().geometryPreview).toEqual(compact)
    expect(useBoard.getState().geometryGesture!.pushDirection).toBe('right')
    useBoard.getState().endGeometry('6')
    useBoard.getState().beginGeometry('6', 'bottomRight')
    useBoard.getState().previewGeometry('6', { ...compact[0], width: 379, height: 250 })
    expect(useBoard.getState().geometryGesture!.pushDirection).toBe('down')
  })
  it('关闭时不拦截原来自由拖动/缩放，不存在的卡片不能开始手势', () => {
    useBoard.setState({ rooms })
    expect(useBoard.getState().beginGeometry('6', 'drag')).toBe(false)
    useBoard.getState().update('6', { x: 440 })
    expect(useBoard.getState().rooms[0].x).toBe(440)
    useBoard.getState().setAvoidOverlap(true)
    expect(useBoard.getState().beginGeometry('deleted', 'drag')).toBe(false)
  })
})
