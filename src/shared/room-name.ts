import type { RoomTile } from './contracts'

/** 侧栏和卡片标题共用主播昵称；直播标题和房间号留在聚焦详情中。 */
export function roomDisplayName(room: Pick<RoomTile, 'title' | 'anchor'>): string {
  return room.anchor?.trim() || '主播昵称待获取'
}
