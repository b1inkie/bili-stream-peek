import { afterEach, describe, expect, it, vi } from 'vitest'
import type { ReactElement } from 'react'
import { newTile } from '../src/shared/layout'
import { reorderRooms } from '../src/shared/room-order'

// 直接回归组件的指针事件链，不创建 Electron/浏览器或依赖新增 DOM 环境。
const hooks = vi.hoisted(() => ({ effects: [] as (() => void | (() => void))[], refs: [] as { current: any }[], states: [] as ReturnType<typeof vi.fn>[] }))
const board = vi.hoisted(() => ({ state: null as any }))
vi.mock('react', async importOriginal => ({
  ...await importOriginal<typeof import('react')>(),
  useRef: (current: unknown) => { const ref = { current }; hooks.refs.push(ref); return ref },
  useState: (value: unknown) => { const setter = vi.fn(); hooks.states.push(setter); return [value, setter] },
  useEffect: (effect: () => void | (() => void)) => { hooks.effects.push(effect) }
}))
vi.mock('react-dom', () => ({ createPortal: (children: unknown) => children }))
vi.mock('../src/renderer/src/store', () => ({ useBoard: Object.assign((selector: (state: any) => unknown) => selector(board.state), { getState: () => board.state }) }))
vi.mock('../src/renderer/src/room-entry-state', () => ({ useRoomEntries: (selector: (state: unknown) => unknown) => selector({ entries: {} }), observeRoomEntries: () => () => {} }))
import { SidebarRoomList } from '../src/renderer/src/SidebarRoomList'

type Element = ReactElement<any>
function children(element: Element): Element[] {
  return [element.props.children].flat(Infinity).filter(child => child && typeof child === 'object')
}
function descendants(element: Element): Element[] {
  return [element, ...children(element).flatMap(descendants)]
}
const cleanups: (() => void)[] = []
afterEach(() => { cleanups.splice(0).forEach(cleanup => cleanup()); vi.unstubAllGlobals(); hooks.effects.length = 0 })
function setup(count = 5, viewportBottom = 600) {
  hooks.effects.length = 0; hooks.refs.length = 0; hooks.states.length = 0
  board.state = { rooms: Array.from({ length: count }, (_, i) => newTile(String(i + 1), i, 1000)), paused: { '1': true }, playback: {}, liveStatuses: {}, reorder: vi.fn((source, target, edge) => {
    board.state.rooms = reorderRooms(board.state.rooms, source, target, edge)
  }) }
  const classes = new Set<string>(), windowEvents = new Map<string, Function>(), documentEvents = new Map<string, Function>()
  vi.stubGlobal('window', { addEventListener: (name: string, fn: Function) => windowEvents.set(name, fn), removeEventListener: (name: string) => windowEvents.delete(name) })
  vi.stubGlobal('document', { hidden: false, documentElement: { classList: { add: (name: string) => classes.add(name), remove: (name: string) => classes.delete(name) } }, addEventListener: (name: string, fn: Function) => documentEvents.set(name, fn), removeEventListener: (name: string) => documentEvents.delete(name) })
  const frames = new Map<number, FrameRequestCallback>()
  let frameId = 0
  vi.stubGlobal('requestAnimationFrame', (fn: FrameRequestCallback) => { frames.set(++frameId, fn); return frameId })
  vi.stubGlobal('cancelAnimationFrame', (id: number) => frames.delete(id))
  const list = { scrollTop: 0, getBoundingClientRect: () => ({ left: 60, right: 240, top: 100, bottom: viewportBottom }), querySelectorAll: () => board.state.rooms.map((room: { id: string }, index: number) => ({ dataset: { sidebarRoom: room.id }, getBoundingClientRect: () => ({ top: 100 + index * 38 - list.scrollTop, bottom: 135 + index * 38 - list.scrollTop }) })) }
  const tree = SidebarRoomList({ selected: '', onSelect: vi.fn() }) as Element
  tree.props.ref.current = list
  const handle = descendants(tree).find(element => element.props.className === 'room-drag-handle')!
  let captured = false
  const button = { focus: vi.fn(), closest: () => ({ getBoundingClientRect: () => ({ left: 60, top: 100, width: 180, height: 35 }) }), setPointerCapture: vi.fn(() => { captured = true }), hasPointerCapture: () => captured, releasePointerCapture: vi.fn(() => { captured = false }) }
  const event = (x: number, y: number, extras = {}) => ({ currentTarget: button, pointerId: 1, isPrimary: true, button: 0, clientX: x, clientY: y, preventDefault: vi.fn(), ...extras })
  for (const effect of hooks.effects) { const cleanup = effect(); if (cleanup) cleanups.push(cleanup) }
  return { handle: handle.props, rows: descendants(tree).filter(element => element.props['data-sidebar-room']).map(element => element.props), contextState: hooks.states[4], button, event, list, classes, frames, windowEvents, documentEvents, previewState: hooks.states[3], attachPreview() { const ghost = { style: { transform: '' } }; hooks.refs[2].current = ghost; return ghost }, order: () => board.state.rooms.map((room: { id: string }) => room.id), tick(time: number) { const tasks = [...frames.values()]; frames.clear(); tasks.forEach(fn => fn(time)) } }
}

describe('侧栏捕获式手柄拖动', () => {
  it('只响应主键，达到拖动阈值才显示抓取，底部空白松手正常插到末尾', () => {
    const t = setup()
    t.handle.onPointerDown(t.event(80, 115, { button: 2 }))
    expect(t.button.setPointerCapture).not.toHaveBeenCalled()
    t.handle.onPointerDown(t.event(80, 115))
    expect(t.button.setPointerCapture).toHaveBeenCalledWith(1)
    t.handle.onPointerMove(t.event(81, 116))
    expect(t.classes.has('room-order-dragging')).toBe(false)
    t.handle.onPointerMove(t.event(150, 550))
    expect(t.classes.has('room-order-dragging')).toBe(true)
    // 中途移动不重排房间，只有松手提交。
    expect(t.order()).toEqual(['1', '2', '3', '4', '5'])
    t.handle.onPointerUp(t.event(150, 550))
    expect(t.order()).toEqual(['2', '3', '4', '5', '1'])
    expect(board.state.reorder).toHaveBeenCalledTimes(1)
    expect(board.state.paused).toEqual({ '1': true })
    expect(t.button.releasePointerCapture).toHaveBeenCalledWith(1)
    expect(t.classes.size).toBe(0)
    expect(t.frames.size).toBe(0)
    t.handle.onLostPointerCapture()
    expect(board.state.reorder).toHaveBeenCalledTimes(1)
  })
  it('跨过条目间隙和子图标保持同一捕获，错误指针的事件不能提交', () => {
    const t = setup()
    t.handle.onPointerDown(t.event(80, 115))
    for (const [x, y] of [[70, 145], [230, 174], [100, 215], [200, 260]]) {
      t.handle.onPointerMove(t.event(x, y))
      expect(t.classes.has('room-order-dragging')).toBe(true)
      expect(t.button.hasPointerCapture()).toBe(true)
    }
    t.handle.onPointerUp(t.event(200, 260, { pointerId: 2 }))
    expect(board.state.reorder).not.toHaveBeenCalled()
    t.handle.onPointerUp(t.event(150, 136))
    expect(t.order()).toEqual(['1', '2', '3', '4', '5'])
    expect(t.classes.size).toBe(0)
  })
  it('超过阈值后创建与源条目同尺寸的预览，每次移动跟手，松手清理预览', () => {
    const t = setup()
    t.handle.onPointerDown(t.event(80, 115))
    expect(t.previewState).not.toHaveBeenCalled()
    t.handle.onPointerMove(t.event(81, 116))
    expect(t.previewState).not.toHaveBeenCalled()
    t.handle.onPointerMove(t.event(150, 550))
    expect(t.previewState).toHaveBeenCalledWith({ width: 180, height: 35, offsetX: 20, offsetY: 15, name: '主播昵称待获取', indicator: 'unknown' })
    const ghost = t.attachPreview()
    t.tick(16)
    expect(ghost.style.transform).toBe('translate3d(130px, 535px, 0)')
    t.handle.onPointerMove(t.event(175, 580))
    expect(ghost.style.transform).toBe('translate3d(155px, 565px, 0)')
    expect(t.previewState).toHaveBeenCalledTimes(1)
    t.handle.onPointerUp(t.event(175, 580))
    expect(t.previewState).toHaveBeenLastCalledWith(null)
    expect(t.order().at(-1)).toBe('1')
  })
  it('停留自动滚动时预览固定跟着指针，不跟源条目一起滚走', () => {
    const t = setup(24, 300)
    t.handle.onPointerDown(t.event(80, 115)); t.handle.onPointerMove(t.event(150, 299))
    const ghost = t.attachPreview()
    t.tick(16)
    expect(ghost.style.transform).toBe('translate3d(130px, 284px, 0)')
    for (let time = 32; time < 600; time += 16) t.tick(time)
    expect(t.list.scrollTop).toBeGreaterThan(200)
    expect(ghost.style.transform).toBe('translate3d(130px, 284px, 0)')
    t.handle.onPointerCancel()
    expect(t.previewState).toHaveBeenLastCalledWith(null)
  })
  it.each(['escape', 'cancel', 'lost-capture', 'blur', 'hidden', 'unmount', 'outside'] as const)('%s 结束拖动不提交，清除光标和滚动循环', reason => {
    const t = setup()
    t.handle.onPointerDown(t.event(80, 115)); t.handle.onPointerMove(t.event(150, 590))
    if (reason === 'escape') t.documentEvents.get('keydown')!({ key: 'Escape', preventDefault() {}, stopPropagation() {} })
    if (reason === 'cancel') t.handle.onPointerCancel()
    if (reason === 'lost-capture') t.handle.onLostPointerCapture()
    if (reason === 'blur') t.windowEvents.get('blur')!()
    if (reason === 'hidden') { Object.assign(document, { hidden: true }); t.documentEvents.get('visibilitychange')!() }
    if (reason === 'unmount') cleanups.splice(0).forEach(cleanup => cleanup())
    if (reason === 'outside') t.handle.onPointerUp(t.event(900, 590))
    expect(board.state.reorder).not.toHaveBeenCalled()
    expect(t.classes.size).toBe(0)
    expect(t.frames.size).toBe(0)
    if (reason !== 'unmount') expect(t.previewState).toHaveBeenLastCalledWith(null)
  })
  it('指针停在底部也持续滚动，刷新落点后放到长列表最后', () => {
    const t = setup(24, 300)
    t.handle.onPointerDown(t.event(80, 115)); t.handle.onPointerMove(t.event(150, 299))
    t.tick(16)
    const previous = t.list.scrollTop
    t.tick(32)
    expect(t.list.scrollTop).toBeGreaterThan(previous)
    expect(t.frames.size).toBe(1)
    // 长时间停留在底部直到看到末尾，计算与滚动位置保持同步。
    for (let time = 48; time < 1800; time += 16) t.tick(time)
    t.handle.onPointerUp(t.event(150, 299))
    expect(t.order().at(-1)).toBe('1')
    expect(t.frames.size).toBe(0)
  })
  it('右键和Shift+F10打开对应条目菜单，不排序、播放或选中；拖动中不能弹出菜单', () => {
    const t = setup()
    const opener = { focus: vi.fn() }
    const row = { querySelector: () => opener, getBoundingClientRect: () => ({ right: 240, top: 138 }) }
    const event = { currentTarget: row, clientX: 180, clientY: 156, preventDefault: vi.fn(), stopPropagation: vi.fn() }
    t.rows[1].onContextMenu(event)
    expect(event.preventDefault).toHaveBeenCalled()
    expect(t.contextState).toHaveBeenLastCalledWith({ roomId: '2', x: 180, y: 156, opener })
    t.rows[1].onKeyDown({ ...event, key: 'F10', shiftKey: true })
    expect(t.contextState).toHaveBeenLastCalledWith({ roomId: '2', x: 240, y: 138, opener })
    t.rows[1].onKeyDown({ ...event, key: 'ContextMenu' })
    expect(t.contextState).toHaveBeenCalledTimes(3)
    t.rows[1].onKeyDown({ ...event, key: 'Enter' })
    expect(t.contextState).toHaveBeenCalledTimes(3)
    t.handle.onPointerDown(t.event(80, 115))
    expect(t.contextState).toHaveBeenLastCalledWith(null)
    t.rows[1].onContextMenu(event)
    expect(t.contextState).toHaveBeenCalledTimes(4)
    expect(board.state.reorder).not.toHaveBeenCalled()
    expect(t.order()).toEqual(['1', '2', '3', '4', '5'])
    expect(board.state.paused).toEqual({ '1': true })
  })
})
