import type { RoomTile } from './contracts'

export type DropEdge = 'before' | 'after'

export interface RoomDropTarget { id: string; edge: DropEdge }
export interface RoomRowBounds { id: string; top: number; bottom: number }
export interface RoomDragPreview { width: number; height: number; offsetX: number; offsetY: number }

/** 保留手柄按下处的偏移，不在开始拖动或列表滚动时把条目跳到鼠标中心。 */
export function roomDragPreviewPosition(clientX: number, clientY: number, preview: RoomDragPreview): { x: number; y: number } {
  return { x: clientX - preview.offsetX, y: clientY - preview.offsetY }
}

/** 整个列表都是落点：间隙连续，首尾空白分别落到最前/最后。 */
export function roomDropTarget(sourceId: string, clientY: number, rows: RoomRowBounds[]): RoomDropTarget | null {
  if (!Number.isFinite(clientY) || !rows.some(row => row.id === sourceId)) return null
  const candidates = rows.filter(row => row.id !== sourceId)
  for (const row of candidates) {
    if (clientY < (row.top + row.bottom) / 2) return { id: row.id, edge: 'before' }
  }
  const last = candidates.at(-1)
  return last ? { id: last.id, edge: 'after' } : null
}

/** 像素/秒；边缘停留也滚动，不需要继续晃动鼠标。实际滚动由列表自身夹紧。 */
export function roomDragScrollSpeed(clientY: number, top: number, bottom: number): number {
  if (![clientY, top, bottom].every(Number.isFinite) || bottom <= top) return 0
  const zone = Math.min(36, (bottom - top) / 3)
  if (clientY < top + zone) return -600 * Math.min(1, (top + zone - clientY) / zone)
  if (clientY > bottom - zone) return 600 * Math.min(1, (clientY - bottom + zone) / zone)
  return 0
}

/** 只改变列表顺序，保留每个房间对象及其几何、画质与音量。 */
export function reorderRooms(rooms: RoomTile[], sourceId: string, targetId: string, edge: DropEdge): RoomTile[] {
  if (sourceId === targetId) return rooms
  const source = rooms.find(room => room.id === sourceId)
  if (!source || !rooms.some(room => room.id === targetId)) return rooms
  const result = rooms.filter(room => room.id !== sourceId)
  const target = result.findIndex(room => room.id === targetId) + (edge === 'after' ? 1 : 0)
  result.splice(target, 0, source)
  return result.every((room, index) => room === rooms[index]) ? rooms : result
}

/** 侧栏顺序独立变化时，让画布已有视频节点保持原顺序，新增节点追加。 */
export function reconcileCanvasOrder(previous: string[], rooms: RoomTile[]): string[] {
  const present = new Set(rooms.map(room => room.id))
  const kept = previous.filter(id => present.has(id))
  const known = new Set(kept)
  return [...kept, ...rooms.filter(room => !known.has(room.id)).map(room => room.id)]
}
