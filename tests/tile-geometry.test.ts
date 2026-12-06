import { describe, expect, it } from 'vitest'
import { workspaceSchema } from '../src/shared/contracts'
import { addTile, arrangeTiles, newTile } from '../src/shared/layout'
import { DEFAULT_TILE_WIDTH, EXPANDED_TILE_WIDTH, MIN_TILE_HEIGHT, MIN_TILE_WIDTH, TILE_BORDER, tileSize } from '../src/shared/tile-geometry'
import { useBoard } from '../src/renderer/src/store'

function expectVideoRatio(size: { width: number; height: number }) {
  const inset = TILE_BORDER * 2
  expect(Math.abs((size.height - inset) - (size.width - inset) * 9 / 16)).toBeLessThanOrEqual(0.5)
}

describe('画面内控件的卡片尺寸', () => {
  it('新增与放大/还原共用16:9内容尺寸，不再预留控件高度', () => {
    const room = newTile('6', 0, 1000)
    expect(room).toMatchObject({ width: DEFAULT_TILE_WIDTH, height: 226 })
    expect(addTile([], '7', 1000, 'preview')[0]).toMatchObject(tileSize(DEFAULT_TILE_WIDTH))
    expect(tileSize(EXPANDED_TILE_WIDTH)).toEqual({ width: 680, height: 383 })
    for (const width of [MIN_TILE_WIDTH, DEFAULT_TILE_WIDTH, 441, 520, EXPANDED_TILE_WIDTH]) expectVideoRatio(tileSize(width))
  })
  it('自动排列各档窗口宽度均匹配画面比例，保留房间偏好', () => {
    const rooms = Array.from({ length: 8 }, (_, index) => ({ ...newTile(String(index + 1), index, 1000), title: '直播标题', anchor: '主播', quality: 150 as const }))
    for (const boardWidth of [320, 680, 960, 1400, 2200]) {
      const arranged = arrangeTiles(rooms, boardWidth)
      for (const room of arranged) {
        expectVideoRatio(room)
        expect(room.width).toBeGreaterThanOrEqual(MIN_TILE_WIDTH)
        expect(room.height).toBeGreaterThanOrEqual(MIN_TILE_HEIGHT)
        expect(room).toMatchObject({ title: '直播标题', anchor: '主播', quality: 150, muted: true })
      }
      const bottomOfFirst = arranged[0].y + arranged[0].height
      const nextRow = arranged.find(room => room.y > arranged[0].y)
      if (nextRow) expect(nextRow.y).toBe(bottomOfFirst + 20)
    }
  })
  it('最小尺寸可保存，旧的手动布局不被强制改写', () => {
    const room = { ...newTile('6', 0, 1000), ...tileSize(MIN_TILE_WIDTH) }
    expect(workspaceSchema.safeParse({ version: 1, rooms: [room] }).success).toBe(true)
    expect(workspaceSchema.safeParse({ version: 1, rooms: [{ ...room, height: MIN_TILE_HEIGHT - 1 }] }).success).toBe(false)
    const legacy = { ...room, width: 400, height: 276 }
    expect(workspaceSchema.parse({ version: 1, rooms: [legacy] }).rooms[0]).toEqual(legacy)
  })
  it('重新排列及放大还原仅更新几何，不恢复暂停或重建播放状态', () => {
    const room = newTile('6', 0, 1000)
    useBoard.setState({ rooms: [room], paused: { '6': true }, playback: { '6': { phase: 'paused' } }, loaded: true })
    try {
      const before = useBoard.getState()
      useBoard.getState().arrange(1000)
      useBoard.getState().update('6', tileSize(EXPANDED_TILE_WIDTH))
      useBoard.getState().update('6', tileSize(DEFAULT_TILE_WIDTH))
      expect(useBoard.getState().paused).toBe(before.paused)
      expect(useBoard.getState().playback).toBe(before.playback)
      expectVideoRatio(useBoard.getState().rooms[0])
    } finally { useBoard.setState({ rooms: [], paused: {}, playback: {}, loaded: false }) }
  })
})
