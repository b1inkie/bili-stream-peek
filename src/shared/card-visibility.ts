import type { RoomTile } from './contracts'
import { applyLayoutGeometry, normalizeLayout, type CanvasBounds } from './collision-layout'

/** 房间收藏与画布卡片分开；收起只卸载播放器，不删除房间。 */
export function visibleCards(rooms: RoomTile[]): RoomTile[] {
  return rooms.filter(room => !room.cardClosed)
}

export function normalizeVisibleLayout(rooms: RoomTile[], viewport: CanvasBounds, gap: number) {
  const visible = visibleCards(rooms)
  const result = normalizeLayout(visible, viewport, gap)
  return { ...result, rooms: applyLayoutGeometry(rooms, result.rooms) }
}
