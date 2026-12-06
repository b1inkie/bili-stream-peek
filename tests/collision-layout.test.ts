import { describe, expect, it } from 'vitest'
import { newTile } from '../src/shared/layout'
import { CANVAS_PADDING, CARD_GAP, applyLayoutGeometry, layoutBounds, normalizeLayout, overlaps, resizePushDirection, solveCollision, validLayout, type GeometryIntent, type CanvasBounds } from '../src/shared/collision-layout'
import { MIN_TILE_HEIGHT, MIN_TILE_WIDTH, tileSize } from '../src/shared/tile-geometry'
const tile = (id: string, x: number, y: number, width = 400) => ({ ...newTile(id, 0, 1200), ...tileSize(width), x, y })
const wide = { width: 1400, height: 900 }

describe('避免重叠布局求解', () => {
  it('有空间先沿拖动方向移动邻居，不缩小、不改变源对象', () => {
    const rooms = [tile('1', 16, 16), tile('2', 440, 16)]
    const result = solveCollision(rooms, '1', { ...rooms[0], x: 150 }, wide, 'drag')
    expect(result.limited).toBe(false)
    expect(result.rooms[1]).toMatchObject({ x: 558, width: 400, height: rooms[1].height })
    expect(validLayout(result.rooms, wide)).toBe(true)
    expect(rooms[0].x).toBe(16); expect(rooms[1].x).toBe(440)
  })
  it('连续推挤直到边缘后按邻居原比例缩小，不能扩展操作边界逃避碰撞', () => {
    const bounds = { width: 1100, height: 700 }
    const rooms = [tile('1', 16, 16, 300), tile('2', 340, 16, 300), tile('3', 664, 16, 400)]
    const result = solveCollision(rooms, '1', { ...rooms[0], x: 150 }, bounds, 'drag')
    expect(result.rooms[1].x).toBe(458)
    expect(result.rooms[2].x).toBe(766)
    expect(result.rooms[2].width).toBeLessThan(400)
    expect(result.rooms[2].x + result.rooms[2].width).toBeCloseTo(1084)
    expect(result.rooms[2].width / result.rooms[2].height).toBeCloseTo(rooms[2].width / rooms[2].height)
    expect(validLayout(result.rooms, bounds)).toBe(true)
    expect(result.limited).toBe(false)
  })
  it('缩放向右/左/上/下都推开邻居，边缘卡片达到最小时限制主动缩放', () => {
    const cases: { rooms: ReturnType<typeof tile>[]; desired: object; intent: GeometryIntent; bounds: CanvasBounds }[] = [
      { rooms: [tile('1', 16, 16), tile('2', 440, 16)], desired: { width: 700 }, intent: 'right', bounds: { width: 1000, height: 700 } },
      { rooms: [tile('1', 500, 16), tile('2', 16, 16)], desired: { width: 700, x: 200 }, intent: 'left', bounds: { width: 1000, height: 700 } },
      { rooms: [tile('1', 16, 16), tile('2', 16, 270)], desired: { height: 500 }, intent: 'bottom', bounds: { width: 1000, height: 700 } },
      { rooms: [tile('1', 16, 450), tile('2', 16, 100)], desired: { height: 600, y: 76 }, intent: 'top', bounds: { width: 1000, height: 750 } }
    ]
    for (const sample of cases) {
      expect(validLayout(sample.rooms, sample.bounds)).toBe(true)
      const result = solveCollision(sample.rooms, '1', { ...sample.rooms[0], ...sample.desired }, sample.bounds, sample.intent)
      expect(validLayout(result.rooms, sample.bounds)).toBe(true)
      expect(result.rooms.every(room => room.width >= MIN_TILE_WIDTH && room.height >= MIN_TILE_HEIGHT)).toBe(true)
      expect(result.rooms[1]).not.toEqual(sample.rooms[1])
    }
    const bounds = { width: 800, height: 600 }, rooms = [tile('1', 16, 16), tile('2', 424, 16, 360)]
    const result = solveCollision(rooms, '1', { ...rooms[0], width: 700 }, bounds, 'right')
    expect(result.limited).toBe(true)
    expect(result.active.width).toBeLessThan(700)
    // 保持原比例时，最小高度可能先于最小宽度到达（取整后的16:9尺寸）。
    expect(result.rooms[1].width).toBeGreaterThanOrEqual(MIN_TILE_WIDTH)
    expect(result.rooms[1].width).toBeLessThan(MIN_TILE_WIDTH + 1)
    expect(result.rooms[1].height).toBeCloseTo(MIN_TILE_HEIGHT, 1)
    expect(validLayout(result.rooms, bounds)).toBe(true)
  })
  it('快速一次跨过整张卡片也会推挤，不允许从邻居身体中穿过去', () => {
    const rooms = [tile('1', 16, 16, 280), tile('2', 350, 16, 280)]
    const bounds = { width: 1800, height: 700 }
    const result = solveCollision(rooms, '1', { ...rooms[0], x: 1000 }, bounds, 'drag')
    expect(result.active.x).toBe(1000)
    expect(result.rooms[1].x).toBe(1288)
    expect(validLayout(result.rooms, bounds)).toBe(true)
    const blocked = solveCollision(rooms, '1', { ...rooms[0], x: 1000 }, { width: 950, height: 700 }, 'drag')
    expect(blocked.limited).toBe(true)
    expect(blocked.active.x).toBeLessThan(blocked.rooms[1].x)
    expect(blocked.active.x + blocked.active.width + CARD_GAP).toBeCloseTo(blocked.rooms[1].x, 1)
    expect(blocked.rooms[1].x + blocked.rooms[1].width).toBeCloseTo(934, 1)
    expect(validLayout(blocked.rooms, { width: 950, height: 700 })).toBe(true)
  })
  it('每次从同一快照计算，反向拖回后邻居恢复，不越缩越小；位置不会累乘', () => {
    const rooms = [tile('1', 16, 16), tile('2', 440, 16)]
    const bounds = { width: 1000, height: 700 }
    const first = solveCollision(rooms, '1', { ...rooms[0], x: 150 }, bounds, 'drag')
    const repeated = solveCollision(rooms, '1', { ...rooms[0], x: 150 }, bounds, 'drag')
    expect(repeated.rooms).toEqual(first.rooms)
    const back = solveCollision(rooms, '1', rooms[0], bounds, 'drag')
    expect(back.rooms).toEqual(rooms)
  })
  it('四个角的缩放保留相对固定边，所有卡片均在边界内且互不重叠', () => {
    const rooms = [tile('1', 500, 350), tile('2', 16, 16), tile('3', 920, 350)]
    for (const intent of ['topLeft', 'topRight', 'bottomLeft', 'bottomRight'] as const) {
      const result = solveCollision(rooms, '1', { ...rooms[0], x: 320, y: 250, width: 580, height: 326 }, wide, intent)
      expect(validLayout(result.rooms, wide)).toBe(true)
      if (intent.toLowerCase().includes('left')) expect(result.active.x + result.active.width).toBeCloseTo(900)
      else expect(result.active.x).toBe(500)
      if (intent.toLowerCase().includes('top')) expect(result.active.y + result.active.height).toBeCloseTo(rooms[0].y + rooms[0].height)
      else expect(result.active.y).toBe(350)
    }
  })
  it('拖角首次有效移动固定推挤轴，缩小后再放大和1px微颤不会反复换轴', () => {
    const start = tile('1', 500, 350, 300)
    const cases = [
      ['bottomRight', 30, 29, 'right'], ['bottomRight', 29, 30, 'down'],
      ['topLeft', -30, -29, 'left'], ['topLeft', -29, -30, 'up'],
      ['topRight', -30, -29, 'right'], ['topRight', -29, -30, 'up'],
      ['bottomLeft', 30, 29, 'left'], ['bottomLeft', 29, 30, 'down']
    ] as const
    for (const [intent, dx, dy, direction] of cases) {
      expect(resizePushDirection(start, { ...start, width: start.width + 1, height: start.height + 2 }, intent)).toBeUndefined()
      const lock = resizePushDirection(start, { ...start, width: start.width + dx, height: start.height + dy }, intent)
      expect(lock).toBe(direction)
      expect(resizePushDirection(start, start, intent, lock)).toBe(direction)
      expect(resizePushDirection(start, { ...start, width: start.width + dy, height: start.height + dx }, intent, lock)).toBe(direction)
    }
    expect(resizePushDirection(start, { ...start, x: 700 }, 'drag')).toBeUndefined()
    for (const intent of ['left', 'right', 'top', 'bottom'] as const) {
      expect(resizePushDirection(start, { ...start, width: start.width - 30, height: start.height - 30 }, intent)).toBe(({ left: 'left', right: 'right', top: 'up', bottom: 'down' })[intent])
    }
  })
  it('启用时仅在重叠/越界时整理，合法手动布局保留引用，密集房间向下扩展', () => {
    const valid = [tile('1', 30, 40), tile('2', 460, 300)]
    expect(normalizeLayout(valid, wide)).toMatchObject({ rooms: valid, arranged: false })
    expect(normalizeLayout(valid, wide).rooms).toBe(valid)
    const overlapping = Array.from({ length: 24 }, (_, index) => tile(String(index + 1), 24, 24))
    const normalized = normalizeLayout(overlapping, { width: 650, height: 500 })
    expect(normalized.arranged).toBe(true)
    expect(normalized.bounds.height).toBeGreaterThan(500)
    expect(validLayout(normalized.rooms, normalized.bounds)).toBe(true)
    expect(normalizeLayout(normalized.rooms, normalized.bounds).rooms).toBe(normalized.rooms)
    expect(normalized.rooms.map(room => room.id)).toEqual(overlapping.map(room => room.id))
  })
  it('画布变窄时保持可用尺寸，处理极端手动长宽比，无负数或NaN', () => {
    const rooms = [{ ...tile('1', 24, 24, 900), height: MIN_TILE_HEIGHT }]
    const result = normalizeLayout(rooms, { width: 380, height: 400 })
    expect(result.rooms[0].width).toBe(348)
    expect(result.rooms[0].height).toBe(MIN_TILE_HEIGHT)
    expect(validLayout(result.rooms, result.bounds)).toBe(true)
    expect(layoutBounds([], { width: 0, height: 0 }).width).toBeGreaterThanOrEqual(MIN_TILE_WIDTH + CANVAS_PADDING * 2)
  })
  it('提交只覆盖几何，保留操作中更新的昵称/音量/画质/次序和新增房间', () => {
    const original = [tile('1', 16, 16), tile('2', 440, 16)]
    const preview = solveCollision(original, '1', { ...original[0], x: 100 }, wide, 'drag').rooms
    const changed = [{ ...original[1], anchor: '新昵称', muted: false, quality: 150 as const }, original[0], tile('3', 16, 400)]
    const applied = applyLayoutGeometry(changed, preview)
    expect(applied.map(room => room.id)).toEqual(['2', '1', '3'])
    expect(applied[0]).toMatchObject({ anchor: '新昵称', muted: false, quality: 150 })
    expect(applied[2]).toBe(changed[2])
    expect(applyLayoutGeometry(applied, preview)).toBe(applied)
  })
  it('随机密集布局和极端请求仍不重叠、不越界、不修改快照', () => {
    let seed = 42
    const random = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296 }
    for (let trial = 0; trial < 80; trial++) {
      const original = Array.from({ length: 8 }, (_, index) => tile(String(index + 1), random() * 900, random() * 500, 280 + Math.floor(random() * 200)))
      const { rooms, bounds } = normalizeLayout(original, { width: 1000, height: 700 })
      const snapshot = structuredClone(rooms), active = rooms[Math.floor(random() * rooms.length)]
      const desired = { x: random() * 1200 - 100, y: random() * 1000 - 100, width: random() * 1200 + 100, height: random() * 700 + 80 }
      for (const intent of ['drag', 'left', 'right', 'top', 'bottom', 'topLeft', 'bottomRight'] as const) {
        const result = solveCollision(rooms, active.id, desired, bounds, intent)
        expect(validLayout(result.rooms, bounds), `${trial} ${intent}`).toBe(true)
      }
      expect(rooms).toEqual(snapshot)
    }
    expect(overlaps(tile('1', 16, 16), tile('2', 416 + CARD_GAP, 16))).toBe(false)
  })
})
