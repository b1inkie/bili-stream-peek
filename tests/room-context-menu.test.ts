import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { ReactElement } from 'react'

const hooks = vi.hoisted(() => ({ states: [] as any[], refs: [] as { current: any }[], stateIndex: 0, refIndex: 0, effects: [] as (() => void | (() => void))[], layouts: [] as (() => void | (() => void))[] }))
vi.mock('react', async original => ({
  ...await original<typeof import('react')>(),
  useState: (initial: unknown) => {
    const index = hooks.stateIndex++
    if (!(index in hooks.states)) hooks.states[index] = initial
    return [hooks.states[index], (value: unknown) => { hooks.states[index] = value }]
  },
  useRef: (current: unknown) => { const index = hooks.refIndex++; hooks.refs[index] ||= { current }; return hooks.refs[index] },
  useEffect: (effect: () => void | (() => void)) => hooks.effects.push(effect),
  useLayoutEffect: (effect: () => void | (() => void)) => hooks.layouts.push(effect)
}))
vi.mock('react-dom', () => ({ createPortal: (children: unknown) => children }))
import { RoomContextMenu } from '../src/renderer/src/RoomContextMenu'
import { roomAddressActions } from '../src/shared/room-address'

type Element = ReactElement<any>
function descendants(element: Element): Element[] {
  return [element, ...[element.props.children].flat(Infinity).filter(child => child && typeof child === 'object').flatMap(descendants)]
}
class FakeNode {}
const cleanups: (() => void)[] = []
const copy = vi.fn(), close = vi.fn(), notice = vi.fn(), remove = vi.fn()
let active: any, options: any[], opener: any
const events = new Map<string, (event?: any) => void>()
const rect = (left: number, top: number, width: number, height: number) => ({ left, top, right: left + width, bottom: top + height, width, height })
beforeEach(() => {
  hooks.states = []; hooks.refs = []; hooks.stateIndex = 0; hooks.refIndex = 0; hooks.effects = []; hooks.layouts = []
  events.clear(); copy.mockReset(); close.mockReset(); notice.mockReset(); remove.mockReset()
  copy.mockResolvedValue({ ok: true, data: null })
  vi.stubGlobal('Node', FakeNode)
  opener = { isConnected: true, dataset: {}, focus: vi.fn() }
  active = opener
  options = [0, 1, 2].map(index => ({ getBoundingClientRect: () => rect(155, 155 + index * 36, 192, 36), focus: vi.fn(function(this: unknown) { active = this }) }))
  vi.stubGlobal('window', { innerWidth: 900, innerHeight: 620, peek: { copyRoomAddress: copy }, addEventListener: (name: string, fn: (event?: any) => void) => events.set('window:' + name, fn), removeEventListener: (name: string) => events.delete('window:' + name) })
  vi.stubGlobal('document', { get activeElement() { return active }, body: {}, addEventListener: (name: string, fn: (event?: any) => void) => events.set(name, fn), removeEventListener: (name: string) => events.delete(name) })
})
afterEach(() => { cleanups.splice(0).forEach(cleanup => cleanup()); vi.unstubAllGlobals() })
function render() {
  hooks.stateIndex = 0; hooks.refIndex = 0
  const elements = descendants(RoomContextMenu({ menu: { roomId: '6', x: 150, y: 150, opener }, onClose: close, onNotice: notice, onDelete: remove }) as Element)
  const menu = elements.find(element => element.props.role === 'menu')!
  const choices = elements.filter(element => element.props.role === 'menuitem')
  return { menu: menu.props, choices: choices.map(item => item.props), hint: elements.find(element => element.props.role === 'tooltip')?.props }
}
function setup() {
  const view = render()
  view.menu.ref.current = { querySelectorAll: () => options, getBoundingClientRect: () => rect(150, 150, 202, 120), contains: (value: unknown) => options.includes(value), focus: vi.fn(function(this: unknown) { active = this }) }
  for (const layout of hooks.layouts) layout()
  for (const effect of hooks.effects) { const cleanup = effect(); if (cleanup) cleanups.push(cleanup) }
  return view
}
function key(value: string) { return { key: value, preventDefault: vi.fn(), stopPropagation: vi.fn() } as any }

describe('房间右键复制与删除菜单', () => {
  it('菜单打开仅聚焦容器，不显示说明；真实移到某项或键盘聚焦才显示', () => {
    let view = setup()
    expect(view.choices).toHaveLength(3)
    expect(view.choices.map(item => item.role)).toEqual(['menuitem', 'menuitem', 'menuitem'])
    expect(options[0].focus).not.toHaveBeenCalled()
    expect(active).toBe(view.menu.ref.current)
    expect(render().hint).toBeUndefined()
    // 初始位置未动（菜单挂载在指针下）不视为主动悬停。
    expect(view.choices[0].onPointerEnter).toBeUndefined()
    view.choices[0].onPointerMove({ currentTarget: options[0], clientX: 150, clientY: 150 })
    expect(render().hint).toBeUndefined()
    view.choices[0].onPointerMove({ currentTarget: options[0], clientX: 165, clientY: 165 })
    view = render()
    expect(view.hint?.children).toBe(roomAddressActions[0].hint)
    expect(view.hint.style.left).toBeGreaterThan(352)
    expect(view.choices[0]['aria-describedby']).toBe('room-menu-hint')
    view.choices[1].onFocus({ currentTarget: options[1] })
    view = render()
    expect(view.hint.children).toBe(roomAddressActions[1].hint)
    expect(view.hint.style.left).toBeGreaterThan(352)
    view.menu.onPointerLeave()
    expect(render().hint).toBeUndefined()
    expect(copy).not.toHaveBeenCalled()
  })
  it('方向键/Home/End移动，Esc/Tab关闭并恢复焦点，但不重新挂起条目详情', async () => {
    const view = setup()
    expect(render().hint).toBeUndefined()
    view.menu.onKeyDown(key('ArrowDown')); expect(active).toBe(options[0])
    expect(render().hint.children).toBe(roomAddressActions[0].hint)
    view.menu.onKeyDown(key('ArrowDown')); expect(active).toBe(options[1])
    expect(render().hint.children).toBe(roomAddressActions[1].hint)
    view.menu.onKeyDown(key('ArrowDown')); expect(active).toBe(options[2])
    view.menu.onKeyDown(key('ArrowDown')); expect(active).toBe(options[0])
    view.menu.onKeyDown(key('ArrowUp')); expect(active).toBe(options[2])
    view.menu.onKeyDown(key('Home')); expect(active).toBe(options[0])
    view.menu.onKeyDown(key('End')); expect(active).toBe(options[2])
    const escape = key('Escape')
    view.menu.onKeyDown(escape)
    await Promise.resolve()
    expect(escape.preventDefault).toHaveBeenCalled()
    expect(escape.stopPropagation).toHaveBeenCalled()
    expect(close).toHaveBeenCalledTimes(1)
    expect(opener.focus).toHaveBeenCalledWith({ preventScroll: true })
    expect(opener.dataset.suppressHint).toBe('true')
    view.menu.onKeyDown(key('Tab'))
    expect(close).toHaveBeenCalledTimes(1)
    expect(copy).not.toHaveBeenCalled()
  })
  it.each(['room', 'space'] as const)('复制%s只传房间ID和固定类型，关闭菜单并给出成功反馈，不执行其他动作', async (kind) => {
    const view = setup()
    const item = view.choices[kind === 'room' ? 0 : 1]
    item.onClick()
    item.onClick()
    await vi.waitFor(() => expect(notice).toHaveBeenCalledWith(kind === 'room' ? '已复制直播间地址' : '已复制空间地址'))
    expect(copy).toHaveBeenCalledTimes(1)
    expect(copy).toHaveBeenCalledWith({ roomId: '6', kind })
    expect(close).toHaveBeenCalledTimes(1)
    expect(opener.focus).toHaveBeenCalledTimes(1)
  })
  it('接口失败会反馈原因，剪贴板不会被前端填入猜测网址', async () => {
    copy.mockResolvedValue({ ok: false, error: '没有有效 UID' })
    setup().choices[1].onClick()
    await vi.waitFor(() => expect(notice).toHaveBeenCalledWith('没有有效 UID'))
    expect(copy).toHaveBeenCalledTimes(1)
  })
  it('删除直播间为红色独立操作，点击才调用删除，不复制、不再聚焦已被移除的条目', () => {
    let view = setup()
    const item = view.choices[2]
    expect(item.className).toContain('is-danger')
    expect(item.children[1].props.children).toBe('删除直播间')
    item.onFocus({ currentTarget: options[2] })
    view = render()
    expect(view.hint.children).toContain('永久删除')
    expect(remove).not.toHaveBeenCalled()
    item.onClick(); item.onClick()
    expect(remove).toHaveBeenCalledExactlyOnceWith('6')
    expect(copy).not.toHaveBeenCalled()
    expect(close).toHaveBeenCalledTimes(1)
    expect(notice).toHaveBeenCalledWith('已删除直播间')
    expect(opener.focus).not.toHaveBeenCalled()
  })
  it('点击外部、滚动、失焦均关闭，不夺回鼠标正在访问的焦点', () => {
    setup()
    events.get('pointerdown')!({ target: new FakeNode() })
    expect(close).toHaveBeenCalledTimes(1)
    events.get('window:blur')!()
    events.get('window:resize')!()
    events.get('scroll')!({ target: new FakeNode() })
    expect(close).toHaveBeenCalledTimes(1)
    expect(opener.focus).not.toHaveBeenCalled()
    expect(copy).not.toHaveBeenCalled()
  })
})
