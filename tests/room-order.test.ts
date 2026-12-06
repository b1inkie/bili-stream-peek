import { afterEach, describe, expect, it } from 'vitest'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { newTile } from '../src/shared/layout'
import { reconcileCanvasOrder, reorderRooms, roomDragPreviewPosition, roomDragScrollSpeed, roomDropTarget } from '../src/shared/room-order'
import { useBoard } from '../src/renderer/src/store'
import { WorkspaceStore } from '../src/main/storage'

const rooms = ['6', '7', '8', '9'].map((id, index) => ({ ...newTile(id, index, 1000), anchor: `主播${id}` }))
const ids = (value: typeof rooms) => value.map(room => room.id)
afterEach(() => useBoard.setState({ rooms: [], paused: {}, playback: {}, liveStatuses: {}, checkingStatus: {}, loaded: false }))

describe('房间手柄排序', () => {
  it('跨多行上下移动，支持目标前/后插入，保留每个房间对象', () => {
    const moved = reorderRooms(rooms, '6', '8', 'after')
    expect(ids(moved as typeof rooms)).toEqual(['7', '8', '6', '9'])
    expect(ids(reorderRooms(moved, '9', '7', 'before') as typeof rooms)).toEqual(['9', '7', '8', '6'])
    expect(ids(reorderRooms(rooms, '6', '9', 'before') as typeof rooms)).toEqual(['7', '8', '6', '9'])
    expect(ids(reorderRooms(rooms, '9', '7', 'after') as typeof rooms)).toEqual(['6', '7', '9', '8'])
    for (const room of moved) expect(room).toBe(rooms.find(original => original.id === room.id))
    expect(ids(rooms)).toEqual(['6', '7', '8', '9'])
  })
  it('同位置、无效源/目标和取消不产生多余更新', () => {
    expect(reorderRooms(rooms, '6', '6', 'before')).toBe(rooms)
    expect(reorderRooms(rooms, '6', '7', 'before')).toBe(rooms)
    expect(reorderRooms(rooms, '7', '6', 'after')).toBe(rooms)
    expect(reorderRooms(rooms, 'bad', '6', 'before')).toBe(rooms)
    expect(reorderRooms(rooms, '6', 'bad', 'after')).toBe(rooms)
    expect(reorderRooms([], '6', '7', 'before')).toEqual([])
  })
  it('只更新顺序，暂停/媒体/开播状态/控件偏好全部保持', () => {
    useBoard.setState({ rooms, paused: { '6': true, '7': false }, playback: { '6': { phase: 'paused' }, '7': { phase: 'playing' } }, liveStatuses: { '6': { state: 'offline', checkedAt: 1 }, '7': { state: 'live', checkedAt: 1 } }, controlsOnFocus: false, loaded: true })
    const before = useBoard.getState()
    useBoard.getState().reorder('6', '9', 'after')
    const after = useBoard.getState()
    expect(after.rooms.map(room => room.id)).toEqual(['7', '8', '9', '6'])
    for (const key of ['paused', 'playback', 'liveStatuses', 'checkingStatus', 'controlsOnFocus'] as const) expect(after[key]).toBe(before[key])
    for (const room of after.rooms) expect(room).toBe(before.rooms.find(original => original.id === room.id))
    useBoard.getState().reorder('6', '6', 'before')
    expect(useBoard.getState()).toBe(after)
  })
  it('侧栏排序不移动画布视频节点，新增追加、删除移除', () => {
    const initial = reconcileCanvasOrder([], rooms)
    expect(initial).toEqual(['6', '7', '8', '9'])
    const ordered = reorderRooms(rooms, '9', '6', 'before')
    expect(reconcileCanvasOrder(initial, ordered)).toEqual(initial)
    const changed = [...ordered.filter(room => room.id !== '7'), newTile('10', 4, 1000)]
    expect(reconcileCanvasOrder(initial, changed)).toEqual(['6', '8', '9', '10'])
  })
  it('拖动预览保留手柄按下偏移，随指针移动且不受列表滚动影响', () => {
    const preview = { width: 180, height: 35, offsetX: 20, offsetY: 15 }
    expect(roomDragPreviewPosition(80, 115, preview)).toEqual({ x: 60, y: 100 })
    expect(roomDragPreviewPosition(150, 550, preview)).toEqual({ x: 130, y: 535 })
    expect(roomDragPreviewPosition(150, 550, preview)).toEqual(roomDragPreviewPosition(150, 550, preview))
    expect(roomDragPreviewPosition(-10, -20, preview)).toEqual({ x: -30, y: -35 })
    expect(preview).toEqual({ width: 180, height: 35, offsetX: 20, offsetY: 15 })
  })
  it('顶部和底部空白都可放置，越过最后一行仍插入末尾', () => {
    const bounds = rooms.map((room, index) => ({ id: room.id, top: 100 + index * 38, bottom: 135 + index * 38 }))
    expect(roomDropTarget('6', 600, bounds)).toEqual({ id: '9', edge: 'after' })
    expect(roomDropTarget('9', 50, bounds)).toEqual({ id: '6', edge: 'before' })
    const bottom = roomDropTarget('6', 600, bounds)!
    expect(reorderRooms(rooms, '6', bottom.id, bottom.edge).map(room => room.id)).toEqual(['7', '8', '9', '6'])
    const top = roomDropTarget('9', 50, bounds)!
    expect(reorderRooms(rooms, '9', top.id, top.edge).map(room => room.id)).toEqual(['9', '6', '7', '8'])
  })
  it('条目间隙和图标区域使用同一纵向落点，不产生禁止落放区', () => {
    const bounds = rooms.map((room, index) => ({ id: room.id, top: 100 + index * 38, bottom: 135 + index * 38 }))
    for (let y = 95; y <= 280; y++) expect(roomDropTarget('6', y, bounds)).not.toBeNull()
    for (const y of [bounds[1].bottom, bounds[1].bottom + 1, bounds[2].top - 1]) expect(roomDropTarget('6', y, bounds)).toEqual({ id: '8', edge: 'before' })
    expect(roomDropTarget('6', 150, bounds.slice(0, 1))).toBeNull()
    expect(roomDropTarget('bad', 150, bounds)).toBeNull()
    expect(roomDropTarget('6', NaN, bounds)).toBeNull()
    expect(roomDropTarget('6', 150, [])).toBeNull()
  })
  it('自指位置和已在末尾的拖放不改变顺序', () => {
    const bounds = rooms.map((room, index) => ({ id: room.id, top: 100 + index * 38, bottom: 135 + index * 38 }))
    const self = roomDropTarget('7', 150, bounds)!
    expect(reorderRooms(rooms, '7', self.id, self.edge)).toBe(rooms)
    const last = roomDropTarget('9', 600, bounds)!
    expect(reorderRooms(rooms, '9', last.id, last.edge)).toBe(rooms)
  })
  it('停留边缘时持续滚动，速度有界；滚动后重新根据可见位置求落点', () => {
    expect(roomDragScrollSpeed(300, 100, 600)).toBe(0)
    expect(roomDragScrollSpeed(100, 100, 600)).toBe(-600)
    expect(roomDragScrollSpeed(600, 100, 600)).toBe(600)
    expect(roomDragScrollSpeed(5000, 100, 600)).toBe(600)
    expect(roomDragScrollSpeed(-5000, 100, 600)).toBe(-600)
    expect(roomDragScrollSpeed(590, 100, 600)).toBeGreaterThan(0)
    expect(roomDragScrollSpeed(110, 100, 600)).toBeLessThan(0)
    expect(roomDragScrollSpeed(100, 100, 100)).toBe(0)
    expect(roomDragScrollSpeed(NaN, 100, 600)).toBe(0)
    const bounds = rooms.map((room, index) => ({ id: room.id, top: 100 + index * 38, bottom: 135 + index * 38 }))
    expect(roomDropTarget('6', 185, bounds)).toEqual({ id: '8', edge: 'before' })
    expect(roomDropTarget('6', 185, bounds.map(row => ({ ...row, top: row.top - 80, bottom: row.bottom - 80 })))).toEqual({ id: '9', edge: 'after' })
  })
  it('排序后保存重开顺序不变，房间几何与暂停记录不变', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'peek-order-'))
    try {
      const file = join(directory, 'workspace.json'), store = new WorkspaceStore(file)
      const ordered = reorderRooms(rooms, '9', '6', 'before')
      await store.save({ version: 1, rooms: ordered, paused: { '6': true, '7': false } })
      const saved = await new WorkspaceStore(file).load()
      expect(saved.rooms.map(room => room.id)).toEqual(['9', '6', '7', '8'])
      expect(saved.rooms).toEqual(ordered)
      expect(saved.paused).toEqual({ '6': true, '7': false })
    } finally { await rm(directory, { recursive: true }) }
  })
})
