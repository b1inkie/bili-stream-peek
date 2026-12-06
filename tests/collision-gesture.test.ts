import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useBoard } from '../src/renderer/src/store'
import { newTile } from '../src/shared/layout'
const hooks = vi.hoisted(() => ({ effects: [] as (() => void | (() => void))[] }))
vi.mock('react', async original => ({ ...await original<typeof import('react')>(), useRef: (current: unknown) => ({ current }), useEffect: (effect: () => void | (() => void)) => hooks.effects.push(effect) }))
import { useTileGeometryGesture } from '../src/renderer/src/useTileGeometryGesture'
const cleanup: (() => void)[] = []
beforeEach(() => {
  hooks.effects = []
  useBoard.setState({ rooms: [newTile('6', 0, 1200), newTile('7', 1, 1200)], paused: { '6': true, '7': true }, playback: {}, loaded: true, avoidOverlap: false, geometryGesture: null, geometryPreview: null, viewport: { width: 1200, height: 700 } })
  useBoard.getState().setAvoidOverlap(true)
})
afterEach(() => { cleanup.splice(0).forEach(fn => fn()); vi.unstubAllGlobals(); useBoard.setState({ avoidOverlap: false, geometryGesture: null, geometryPreview: null, rooms: [], loaded: false }) })
function setup() {
  const events = new Map<string, Function>(), frames = new Map<number, FrameRequestCallback>()
  let next = 0, captured = false
  class ElementStub { closest() { return null } }
  vi.stubGlobal('Element', ElementStub)
  vi.stubGlobal('window', { addEventListener: (name: string, fn: Function) => events.set(name, fn), removeEventListener: (name: string) => events.delete(name) })
  vi.stubGlobal('document', { hidden: false, addEventListener: (name: string, fn: Function) => events.set(name, fn), removeEventListener: (name: string) => events.delete(name) })
  vi.stubGlobal('requestAnimationFrame', (fn: FrameRequestCallback) => { frames.set(++next, fn); return next })
  vi.stubGlobal('cancelAnimationFrame', (id: number) => frames.delete(id))
  const handle = { setPointerCapture: vi.fn(() => { captured = true }), hasPointerCapture: () => captured, releasePointerCapture: vi.fn(() => { captured = false }) }
  const event = (x: number, y: number, patch: Record<string, any> = {}) => ({ pointerId: 1, button: 0, isPrimary: true, currentTarget: handle, target: Object.assign(new ElementStub(), patch.target || {}), clientX: x, clientY: y, preventDefault: vi.fn(), stopPropagation: vi.fn(), ...Object.fromEntries(Object.entries(patch).filter(([key]) => key !== 'target')) }) as any
  const activate = vi.fn(), gesture = useTileGeometryGesture('6', activate)
  hooks.effects.forEach(effect => { const fn = effect(); if (fn) cleanup.push(fn) })
  return { gesture, event, handle, activate, frames, events, tick() { const pending = [...frames.values()]; frames.clear(); pending.forEach(fn => fn(0)) } }
}
describe('非重叠指针手势', () => {
  it('捕获主指针，动画帧预览，松手提交最后位置；不累计上次预览或改变暂停', () => {
    const t = setup(), original = useBoard.getState().rooms, paused = useBoard.getState().paused
    t.gesture.onPointerDown(t.event(100, 40), 'drag')
    expect(t.handle.setPointerCapture).toHaveBeenCalledWith(1)
    t.gesture.onPointerMove(t.event(200, 40)); t.gesture.onPointerMove(t.event(230, 40))
    expect(t.frames.size).toBe(1)
    expect(useBoard.getState().rooms).toBe(original)
    t.tick()
    expect(useBoard.getState().geometryPreview![0].x).toBe(original[0].x + 130)
    t.gesture.onPointerUp(t.event(230, 40))
    expect(useBoard.getState().rooms[0].x).toBe(original[0].x + 130)
    expect(useBoard.getState().geometryGesture).toBeNull()
    expect(useBoard.getState().paused).toBe(paused)
    expect(t.handle.releasePointerCapture).toHaveBeenCalledWith(1)
    t.gesture.onLostPointerCapture()
    expect(useBoard.getState().rooms[0].x).toBe(original[0].x + 130)
  })
  it('缩放从按下几何计算固定边，错误指针/右键/控件点击不开始', () => {
    const t = setup(), original = useBoard.getState().rooms
    t.gesture.onPointerDown(t.event(100, 40, { button: 2 }), 'drag')
    t.gesture.onPointerDown(t.event(100, 40, { target: { closest: () => ({}) } }), 'drag')
    expect(t.handle.setPointerCapture).not.toHaveBeenCalled()
    t.gesture.onPointerDown(t.event(100, 40), 'bottomRight')
    t.gesture.onPointerMove(t.event(180, 70, { pointerId: 2 }))
    expect(t.frames.size).toBe(0)
    t.gesture.onPointerMove(t.event(180, 70)); t.tick()
    expect(useBoard.getState().geometryPreview![0]).toMatchObject({ x: original[0].x, y: original[0].y, width: original[0].width + 80, height: original[0].height + 30 })
  })
  it('按住缩放时滚动条视口反复变化不丢失捕获，下一帧继续预览且松手不回到起点', () => {
    const t = setup(), original = useBoard.getState().rooms, paused = useBoard.getState().paused
    t.gesture.onPointerDown(t.event(100, 40), 'bottomRight')
    t.gesture.onPointerMove(t.event(180, 70)); t.tick()
    const bounds = useBoard.getState().geometryGesture!.bounds
    for (const width of [1192, 1200, 1192, 1200]) {
      useBoard.getState().setViewport({ width, height: 700 })
      t.gesture.onPointerMove(t.event(181, 71)); t.tick()
      expect(useBoard.getState().geometryGesture!.bounds).toBe(bounds)
      expect(useBoard.getState().geometryPreview![0].width).toBe(original[0].width + 81)
      expect(t.handle.releasePointerCapture).not.toHaveBeenCalled()
    }
    t.gesture.onPointerUp(t.event(181, 71))
    expect(useBoard.getState().rooms[0].width).toBe(original[0].width + 81)
    expect(useBoard.getState().rooms[0].height).toBe(original[0].height + 31)
    expect(useBoard.getState().paused).toBe(paused)
    t.gesture.onLostPointerCapture()
    expect(useBoard.getState().rooms[0].width).toBe(original[0].width + 81)
  })
  it('连续缩小又放大，以及横纵位移在对角线两侧波动时，仍在同一次捕获内顺畅预览', () => {
    const t = setup(), original = useBoard.getState().rooms
    t.gesture.onPointerDown(t.event(100, 100), 'bottomRight')
    for (const [dx, dy] of [[-20, -19], [-40, -41], [-60, -59], [-40, -39], [-10, -11], [20, 19], [19, 20], [21, 20]]) {
      t.gesture.onPointerMove(t.event(100 + dx, 100 + dy)); t.tick()
      const state = useBoard.getState()
      expect(state.geometryGesture).not.toBeNull()
      expect(state.geometryPreview![0].width).toBeCloseTo(original[0].width + dx)
      expect(state.geometryPreview![0].height).toBeCloseTo(original[0].height + dy)
      expect(state.geometryPreview![1].y).toBe(original[1].y)
      expect(t.handle.releasePointerCapture).not.toHaveBeenCalled()
    }
    t.gesture.onPointerUp(t.event(121, 120))
    expect(useBoard.getState().rooms[0].width).toBe(original[0].width + 21)
  })
  it.each(['escape', 'blur', 'hidden', 'cancel', 'lost'] as const)('%s取消恢复按下布局，停止待执行预览，保持暂停', reason => {
    const t = setup(), before = useBoard.getState()
    t.gesture.onPointerDown(t.event(100, 40), 'drag'); t.gesture.onPointerMove(t.event(230, 40)); t.tick()
    if (reason === 'escape') t.events.get('keydown')!({ key: 'Escape', preventDefault() {}, stopPropagation() {} })
    if (reason === 'blur') t.events.get('blur')!()
    if (reason === 'hidden') { Object.assign(document, { hidden: true }); t.events.get('visibilitychange')!() }
    if (reason === 'cancel') t.gesture.onPointerCancel()
    if (reason === 'lost') t.gesture.onLostPointerCapture()
    expect(useBoard.getState().rooms).toBe(before.rooms)
    expect(useBoard.getState().geometryPreview).toBeNull()
    expect(useBoard.getState().geometryGesture).toBeNull()
    expect(useBoard.getState().paused).toBe(before.paused)
    expect(t.frames.size).toBe(0)
  })
})
