import type { RoomTile } from './contracts'
import { MIN_TILE_HEIGHT, MIN_TILE_WIDTH } from './tile-geometry'

export const CARD_GAP = 8
export const CANVAS_PADDING = 16
export interface CanvasBounds { width: number; height: number }
export type Geometry = Pick<RoomTile, 'x' | 'y' | 'width' | 'height'>
export type PushDirection = 'left' | 'right' | 'up' | 'down'
export type GeometryIntent = 'drag' | 'left' | 'right' | 'top' | 'bottom' | 'topLeft' | 'topRight' | 'bottomLeft' | 'bottomRight'
const EPSILON = 0.01
const geometryKeys = ['x', 'y', 'width', 'height'] as const

export function overlaps(a: Geometry, b: Geometry, gap = CARD_GAP): boolean {
  return a.x < b.x + b.width + gap - EPSILON && a.x + a.width + gap > b.x + EPSILON &&
    a.y < b.y + b.height + gap - EPSILON && a.y + a.height + gap > b.y + EPSILON
}
export function layoutBounds(rooms: RoomTile[], viewport: CanvasBounds): CanvasBounds {
  return {
    width: Math.max(MIN_TILE_WIDTH + 2 * CANVAS_PADDING, Math.min(30000, Number.isFinite(viewport.width) ? viewport.width : 1200)),
    height: Math.min(30000, Math.max(Number.isFinite(viewport.height) ? viewport.height : 620, MIN_TILE_HEIGHT + 2 * CANVAS_PADDING, ...rooms.map(room => room.y + room.height + CANVAS_PADDING)))
  }
}
export function validLayout(rooms: RoomTile[], bounds: CanvasBounds, gap = CARD_GAP): boolean {
  return rooms.every((room, index) => geometryKeys.every(key => Number.isFinite(room[key])) &&
    room.width >= MIN_TILE_WIDTH - EPSILON && room.height >= MIN_TILE_HEIGHT - EPSILON &&
    room.x >= CANVAS_PADDING - EPSILON && room.y >= CANVAS_PADDING - EPSILON &&
    room.x + room.width <= bounds.width - CANVAS_PADDING + EPSILON &&
    room.y + room.height <= bounds.height - CANVAS_PADDING + EPSILON &&
    rooms.slice(index + 1).every(other => !overlaps(room, other, gap)))
}
function withGeometry(room: RoomTile, rect: Geometry): RoomTile {
  return geometryKeys.every(key => Math.abs(room[key] - rect[key]) < 0.001) ? room : { ...room, ...rect }
}

/** 保持邻居现有宽高比收缩；到最小尺寸不能再压，交由调用方限制主动卡片。 */
function shrink(room: Geometry, available: number, horizontal: boolean): Geometry | null {
  const scale = Math.min(1, available / (horizontal ? room.width : room.height))
  const width = room.width * scale, height = room.height * scale
  if (width < MIN_TILE_WIDTH - EPSILON || height < MIN_TILE_HEIGHT - EPSILON) return null
  return { ...room, width: Math.max(MIN_TILE_WIDTH, width), height: Math.max(MIN_TILE_HEIGHT, height) }
}

/** 启用/画布变窄时才修复无效布局；合法的手动布局及房间对象原样保留。 */
export function normalizeLayout(rooms: RoomTile[], viewport: CanvasBounds, gap = CARD_GAP): { rooms: RoomTile[]; bounds: CanvasBounds; arranged: boolean } {
  let bounds = layoutBounds(rooms, viewport)
  if (validLayout(rooms, bounds, gap)) return { rooms, bounds, arranged: false }
  const usable = bounds.width - 2 * CANVAS_PADDING
  let x = CANVAS_PADDING, y = CANVAS_PADDING, rowHeight = 0
  const packed = rooms.map(room => {
    const width = Math.max(MIN_TILE_WIDTH, Math.min(room.width, usable, 4000))
    // 极端手动比例无法同时保持比例和最小高度，先保证所有控件仍可用。
    const height = Math.max(MIN_TILE_HEIGHT, Math.min(3000, (30000 - 2 * CANVAS_PADDING) / Math.max(1, rooms.length) - gap, room.height * width / room.width))
    if (x > CANVAS_PADDING && x + width > bounds.width - CANVAS_PADDING + EPSILON) {
      x = CANVAS_PADDING; y += rowHeight + gap; rowHeight = 0
    }
    const result = withGeometry(room, { x, y, width, height })
    x += width + gap; rowHeight = Math.max(rowHeight, height)
    return result
  })
  bounds = layoutBounds(packed, { ...bounds, height: Math.max(viewport.height, y + rowHeight + CANVAS_PADDING) })
  return { rooms: packed, bounds, arranged: true }
}

export function geometryDirection(start: Geometry, next: Geometry, intent: GeometryIntent): PushDirection {
  let dx = next.x - start.x, dy = next.y - start.y
  if (intent !== 'drag') {
    const lower = intent.toLowerCase()
    dx = lower.includes('left') ? next.x - start.x : lower.includes('right') ? next.x + next.width - start.x - start.width : 0
    dy = lower.includes('top') ? next.y - start.y : lower.includes('bottom') ? next.y + next.height - start.y - start.height : 0
  }
  if (Math.abs(dx) >= Math.abs(dy)) return dx < 0 ? 'left' : 'right'
  return dy < 0 ? 'up' : 'down'
}

/** 拖角时首次有效位移选定推挤轴，随后不因1px横纵差异把整列邻居突然变成整行。 */
export function resizePushDirection(start: Geometry, next: Geometry, intent: GeometryIntent, locked?: PushDirection): PushDirection | undefined {
  if (intent === 'drag') return undefined
  if (locked) return locked
  const dx = next.width - start.width, dy = next.height - start.height
  if (Math.max(Math.abs(dx), Math.abs(dy)) < 4) return undefined
  const lower = intent.toLowerCase()
  const horizontal = lower.includes('left') || lower.includes('right')
  const vertical = lower.includes('top') || lower.includes('bottom')
  if (horizontal && (!vertical || Math.abs(dx) >= Math.abs(dy))) return lower.includes('left') ? 'left' : 'right'
  return lower.includes('top') ? 'up' : 'down'
}
function clampGeometry(start: Geometry, desired: Geometry, bounds: CanvasBounds, intent: GeometryIntent): Geometry {
  const right = bounds.width - CANVAS_PADDING, bottom = bounds.height - CANVAS_PADDING
  if (intent === 'drag') return {
    width: start.width, height: start.height,
    x: Math.max(CANVAS_PADDING, Math.min(right - start.width, desired.x)),
    y: Math.max(CANVAS_PADDING, Math.min(bottom - start.height, desired.y))
  }
  const lower = intent.toLowerCase(), leftward = lower.includes('left'), upward = lower.includes('top')
  const fixedRight = start.x + start.width, fixedBottom = start.y + start.height
  const width = Math.max(MIN_TILE_WIDTH, Math.min(4000, leftward ? fixedRight - CANVAS_PADDING : right - start.x, desired.width))
  const height = Math.max(MIN_TILE_HEIGHT, Math.min(3000, upward ? fixedBottom - CANVAS_PADDING : bottom - start.y, desired.height))
  return { width, height, x: leftward ? fixedRight - width : start.x, y: upward ? fixedBottom - height : start.y }
}
function pushLayout(snapshot: RoomTile[], activeId: string, active: Geometry, bounds: CanvasBounds, direction: PushDirection, gap: number): RoomTile[] | null {
  const rooms = snapshot.map(room => room.id === activeId ? withGeometry(room, active) : room)
  const activeIndex = rooms.findIndex(room => room.id === activeId)
  const queue = [activeIndex]
  let iterations = 0
  while (queue.length) {
    if (++iterations > rooms.length * rooms.length * 3) return null
    const source = rooms[queue.shift()!]
    for (let index = 0; index < rooms.length; index++) {
      const room = rooms[index]
      if (room.id === source.id || !overlaps(source, room, gap)) continue
      if (room.id === activeId) return null
      let next: Geometry = { x: room.x, y: room.y, width: room.width, height: room.height }
      if (direction === 'right') {
        next.x = source.x + source.width + gap
        const fit = shrink(next, bounds.width - CANVAS_PADDING - next.x, true)
        if (!fit) return null
        next = fit
      } else if (direction === 'left') {
        const end = source.x - gap
        const fit = shrink(next, end - CANVAS_PADDING, true)
        if (!fit) return null
        next = { ...fit, x: end - fit.width }
      } else if (direction === 'down') {
        next.y = source.y + source.height + gap
        const fit = shrink(next, bounds.height - CANVAS_PADDING - next.y, false)
        if (!fit) return null
        next = fit
      } else {
        const end = source.y - gap
        const fit = shrink(next, end - CANVAS_PADDING, false)
        if (!fit) return null
        next = { ...fit, y: end - fit.height }
      }
      // 收缩只会减小另一轴，不额外位移或放大。
      if (next.x < CANVAS_PADDING - EPSILON || next.y < CANVAS_PADDING - EPSILON) return null
      rooms[index] = withGeometry(room, next)
      queue.push(index)
    }
  }
  return validLayout(rooms, bounds, gap) ? rooms : null
}

export interface CollisionResult { rooms: RoomTile[]; active: Geometry; limited: boolean }
/** 一次操作始终基于按下快照计算；绝不把上一次预览的收缩继续累乘。 */
export function solveCollision(snapshot: RoomTile[], activeId: string, desired: Geometry, bounds: CanvasBounds, intent: GeometryIntent, gap = CARD_GAP, pushDirection?: PushDirection): CollisionResult {
  const start = snapshot.find(room => room.id === activeId)
  if (!start || !geometryKeys.every(key => Number.isFinite(desired[key])) || !validLayout(snapshot, bounds, gap)) {
    return { rooms: snapshot, active: start || desired, limited: true }
  }
  const next = clampGeometry(start, desired, bounds, intent)
  const direction = pushDirection ?? geometryDirection(start, next, intent)
  // 沿本次按下快照到目标做小步推进，防止一次大幅鼠标移动直接穿过整张卡片。
  const distance = Math.max(...geometryKeys.map(key => Math.abs(next[key] - start[key])))
  const steps = Math.max(1, Math.ceil(distance / (MIN_TILE_HEIGHT / 2)))
  const interpolate = (t: number) => Object.fromEntries(geometryKeys.map(key => [key, start[key] + (next[key] - start[key]) * t])) as unknown as Geometry
  let accepted = snapshot
  for (let step = 1; step <= steps; step++) {
    const result = pushLayout(accepted, activeId, interpolate(step / steps), bounds, direction, gap)
    if (result) { accepted = result; continue }
    // 这一小段已碰到最小尺寸/边缘；只接受最后可行位置，不跳过障碍。
    let low = (step - 1) / steps, high = step / steps
    const segmentStart = accepted
    for (let search = 0; search < 18; search++) {
      const t = (low + high) / 2
      const limited = pushLayout(segmentStart, activeId, interpolate(t), bounds, direction, gap)
      if (limited) { accepted = limited; low = t } else high = t
    }
    return { rooms: accepted, active: accepted.find(room => room.id === activeId)!, limited: true }
  }
  return { rooms: accepted, active: accepted.find(room => room.id === activeId)!, limited: geometryKeys.some(key => Math.abs(next[key] - desired[key]) > 0.5) }
}

/** 新增优先寻找空位，满了只向下延伸，不把已有卡片再次全部洗牌。 */
export function placeAddedTile(existing: RoomTile[], added: RoomTile, viewport: CanvasBounds, gap = CARD_GAP): RoomTile[] {
  const normalized = normalizeLayout(existing, viewport, gap)
  const width = Math.min(added.width, normalized.bounds.width - 2 * CANVAS_PADDING)
  const height = Math.max(MIN_TILE_HEIGHT, added.height * width / added.width)
  const xs = [...new Set([CANVAS_PADDING, ...normalized.rooms.map(room => room.x + room.width + gap)])].sort((a, b) => a - b)
  const ys = [...new Set([CANVAS_PADDING, ...normalized.rooms.map(room => room.y + room.height + gap)])].sort((a, b) => a - b)
  for (const y of ys) for (const x of xs) {
    const candidate = { x, y, width, height }
    if (x + width > normalized.bounds.width - CANVAS_PADDING || y + height > 30000 - CANVAS_PADDING) continue
    if (normalized.rooms.every(room => !overlaps(room, candidate, gap))) return [...normalized.rooms, withGeometry(added, candidate)]
  }
  return normalizeLayout([...normalized.rooms, added], viewport, gap).rooms
}
/** 提交时只采纳几何，查询、音量或画质在操作期间的变化不会被快照覆盖。 */
export function applyLayoutGeometry(current: RoomTile[], geometry: RoomTile[]): RoomTile[] {
  const byId = new Map(geometry.map(room => [room.id, room]))
  let changed = false
  const rooms = current.map(room => {
    const rect = byId.get(room.id)
    const next = rect ? withGeometry(room, { x: rect.x, y: rect.y, width: rect.width, height: rect.height }) : room
    if (next !== room) changed = true
    return next
  })
  return changed ? rooms : current
}
