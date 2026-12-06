import { MAX_ROOMS, type RoomTile } from './contracts'
import { DEFAULT_TILE_WIDTH, MIN_TILE_WIDTH, tileSize } from './tile-geometry'
import type { ArrangementGap } from './arrangement'

export function newTile(id: string, index: number, boardWidth: number, quality: RoomTile['quality'] = 'preview'): RoomTile {
  const { width, height } = tileSize(DEFAULT_TILE_WIDTH)
  const columns = Math.max(1, Math.floor((boardWidth - 32) / (width + 20)))
  return { id, x: 24 + (index % columns) * (width + 20), y: 24 + Math.floor(index / columns) * (height + 20), width, height, muted: true, volume: 0.5, quality }
}
export function arrangeTiles(rooms: RoomTile[], boardWidth: number, gap: ArrangementGap = 20): RoomTile[] {
  const columns = Math.max(1, Math.min(4, Math.floor((boardWidth - 48) / 340)))
  const width = Math.max(MIN_TILE_WIDTH, Math.min(520, Math.floor((boardWidth - 48 - (columns - 1) * gap) / columns)))
  const { height } = tileSize(width)
  return rooms.map((room, i) => ({ ...room, width, height, x: 24 + (i % columns) * (width + gap), y: 24 + Math.floor(i / columns) * (height + gap) }))
}
export function addTile(rooms: RoomTile[], id: string, boardWidth: number, quality: RoomTile['quality']): RoomTile[] {
  if (rooms.some(room => room.id === id)) throw new Error('这个直播间已经在画布上了')
  if (rooms.length >= MAX_ROOMS) throw new Error(`最多添加 ${MAX_ROOMS} 个直播间，请先移除部分窗口`)
  return [...rooms, newTile(id, rooms.length, boardWidth, quality)]
}
