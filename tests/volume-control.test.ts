import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { readFileSync } from 'node:fs'
import type { ReactElement } from 'react'
import { volumeMenuPosition } from '../src/shared/menu-position'

const hooks = vi.hoisted(() => ({ states: [] as any[], refs: [] as { current: any }[], stateIndex: 0, refIndex: 0, effects: [] as (() => void | (() => void))[], layouts: [] as (() => void)[] }))
vi.mock('react', async original => ({
  ...await original<typeof import('react')>(),
  useState: (initial: unknown) => {
    const index = hooks.stateIndex++
    if (!(index in hooks.states)) hooks.states[index] = initial
    return [hooks.states[index], (value: unknown) => { hooks.states[index] = value }]
  },
  useRef: (current: unknown) => { const index = hooks.refIndex++; hooks.refs[index] ||= { current }; return hooks.refs[index] },
  useEffect: (callback: () => void | (() => void)) => hooks.effects.push(callback),
  useLayoutEffect: (callback: () => void) => hooks.layouts.push(callback),
  useId: () => 'volume-control-test'
}))
vi.mock('react-dom', () => ({ createPortal: (children: unknown) => children }))
import { VolumeControl } from '../src/renderer/src/VolumeControl'

type Element = ReactElement<any>
function nodes(element: Element): Element[] {
  return [element, ...[element.props.children].flat(Infinity).filter(child => child && typeof child === 'object').flatMap(nodes)]
}
class FakeNode {}
const events = new Map<string, (event: any) => void>(), cleanups: (() => void)[] = []
const onMute = vi.fn(), onSolo = vi.fn(), onVolume = vi.fn()
const rect = (left: number, top: number, width: number, height: number) => ({ left, top, right: left + width, bottom: top + height, width, height })
let active: any, button: any, root: any, menu: any, item: any, slider: any
beforeEach(() => {
  hooks.states = []; hooks.refs = []; hooks.stateIndex = 0; hooks.refIndex = 0; hooks.effects = []; hooks.layouts = []
  events.clear(); onMute.mockReset(); onSolo.mockReset(); onVolume.mockReset(); active = null
  button = Object.assign(new FakeNode(), { dataset: {}, getBoundingClientRect: () => rect(300, 380, 26, 26), focus: vi.fn(() => { active = button }) })
  item = Object.assign(new FakeNode(), { focus: vi.fn(() => { active = item }) })
  slider = new FakeNode()
  menu = { contains: (target: unknown) => target === item, querySelector: () => item, getBoundingClientRect: () => rect(0, 0, 190, 44) }
  root = { contains: (target: unknown) => target === button || target === slider, closest: () => ({ getBoundingClientRect: () => rect(250, 180, 420, 240) }) }
  vi.stubGlobal('Node', FakeNode)
  vi.stubGlobal('window', { innerWidth: 900, innerHeight: 620, addEventListener: (name: string, fn: (event: any) => void) => events.set('window:' + name, fn), removeEventListener: (name: string) => events.delete('window:' + name) })
  vi.stubGlobal('document', { get activeElement() { return active }, body: {}, addEventListener: (name: string, fn: (event: any) => void) => events.set(name, fn), removeEventListener: (name: string) => events.delete(name) })
  vi.useFakeTimers()
  vi.stubGlobal('requestAnimationFrame', (callback: () => void) => { callback(); return 1 })
})
afterEach(() => { cleanups.splice(0).forEach(cleanup => cleanup()); vi.useRealTimers(); vi.unstubAllGlobals() })
function render(muted = true) {
  hooks.stateIndex = 0; hooks.refIndex = 0; hooks.effects = []; hooks.layouts = []
  const tree = VolumeControl({ roomId: '6', muted, volume: 0.35, onMute, onSolo, onVolume }) as Element
  const elements = nodes(tree)
  tree.props.ref.current = root
  const trigger = elements.find(element => element.props['aria-haspopup'] === 'menu')!
  trigger.props.ref.current = button
  const panel = elements.find(element => element.props.role === 'menu')
  if (panel) panel.props.ref.current = menu
  for (const layout of hooks.layouts) layout()
  return { root: tree.props, trigger: trigger.props, menu: panel?.props, items: elements.filter(element => element.props.role === 'menuitem').map(element => element.props), slider: elements.find(element => element.type === 'input')?.props, volume: elements.find(element => element.props.role === 'group')?.props }
}
function effects() { for (const effect of hooks.effects) { const cleanup = effect(); if (cleanup) cleanups.push(cleanup) } }
function key(value: string, target: any = button) { return { key: value, target, preventDefault: vi.fn(), stopPropagation: vi.fn() } }
function open() { render().root.onPointerEnter(); render(); return render() }

describe('卡片声音悬浮菜单', () => {
  it.each([true, false])('悬停同时保留上方滑条和下方菜单；静音为%s时首项仅调用显式开声操作', muted => {
    let view = render(muted)
    expect(view.menu).toBeUndefined()
    view.root.onPointerEnter(); render(muted); view = render(muted)
    expect(view.trigger['aria-expanded']).toBe(true)
    expect(view.trigger['aria-controls']).toBe('volume-control-test volume-control-test-menu')
    expect(view.volume['aria-label']).toBe('音量调节 6')
    expect(view.menu['aria-label']).toBe('声音操作 6')
    expect(view.menu.style).toEqual({ left: 300, top: 412 })
    expect(view.items).toHaveLength(1)
    expect(view.items[0].children[1].props.children).toBe('仅此直播间有声')
    expect(onSolo).not.toHaveBeenCalled()
    view.root.onPointerDownCapture(); view.root.onClickCapture({ detail: 1 }); active = item
    view.items[0].onClick()
    expect(onSolo).toHaveBeenCalledExactlyOnceWith()
    expect(onMute).not.toHaveBeenCalled()
    expect(onVolume).not.toHaveBeenCalled()
    expect(render(muted).menu).toBeUndefined()
    expect(button.focus).toHaveBeenCalledWith({ preventScroll: true })
    expect(button.dataset.focusReturn).toBe('pointer')
    render(muted).trigger.onFocus()
    expect(render(muted).menu).toBeUndefined()
  })
  it('点击原声音按钮仍单独切换静音，拖动和键盘调音量行为不变', () => {
    open().trigger.onClick()
    expect(onMute).toHaveBeenCalledTimes(1)
    expect(onSolo).not.toHaveBeenCalled()
    let view = open()
    view.slider.onPointerDown(); view.slider.onChange({ target: { value: '0.6' } })
    expect(onVolume).toHaveBeenCalledWith(0.6)
    view.root.onPointerLeave(); vi.advanceTimersByTime(200)
    expect(render().menu).toBeDefined() // 正在拖动不会关闭。
    active = slider; view.slider.onPointerUp()
    expect(render().menu).toBeUndefined()
    view = open(); view.slider.onChange({ target: { value: '0.4' } }); view.slider.onKeyUp(key('ArrowUp', slider))
    expect(onVolume).toHaveBeenLastCalledWith(0.4)
    expect(render().menu).toBeUndefined()
    expect(onSolo).not.toHaveBeenCalled()
  })
  it('跨过下方间隙不会关闭，进入portal取消关闭；真正移开才关闭', () => {
    let view = open()
    view.root.onPointerLeave(); vi.advanceTimersByTime(100)
    expect(render().menu).toBeDefined()
    view.menu.onPointerEnter(); vi.advanceTimersByTime(200)
    expect(render().menu).toBeDefined()
    view = render(); view.menu.onPointerLeave(); vi.advanceTimersByTime(151)
    expect(render().menu).toBeUndefined()
    expect(onSolo).not.toHaveBeenCalled()
  })
  it('支持方向键进入首项、Esc/Tab关闭并还焦，不抢外部点击焦点', () => {
    let view = open(); effects()
    active = button
    const down = key('ArrowDown')
    view.root.onKeyDown(down)
    expect(down.preventDefault).toHaveBeenCalled()
    expect(active).toBe(item)
    view.root.onBlurCapture({ relatedTarget: item })
    expect(render().menu).toBeDefined()
    for (const name of ['ArrowUp', 'Home', 'End']) { view.menu.onKeyDown(key(name, item)); expect(active).toBe(item) }
    events.get('keydown')!(key('Escape', item))
    expect(render().menu).toBeUndefined()
    expect(active).toBe(button)
    expect(button.dataset.panelInput).toBe('keyboard')
    render().trigger.onFocus(); expect(render().menu).toBeUndefined()
    view = open(); effects(); active = item
    const tab = key('Tab', item); view.menu.onKeyDown(tab)
    expect(tab.preventDefault).toHaveBeenCalled()
    expect(render().menu).toBeUndefined()
    view = open(); effects(); button.focus.mockClear()
    events.get('pointerdown')!({ target: item })
    expect(render().menu).toBeDefined() // portal内部不当成外部。
    const outside = new FakeNode(); active = outside
    events.get('pointerdown')!({ target: outside })
    expect(render().menu).toBeUndefined()
    expect(button.focus).not.toHaveBeenCalled()
    expect(active).toBe(outside)
    expect(onSolo).not.toHaveBeenCalled()
  })
  it.each(['window:blur', 'window:resize', 'scroll'])('%s关闭悬浮层，无声音副作用', name => {
    open(); effects()
    events.get(name)!({ target: new FakeNode() })
    expect(render().menu).toBeUndefined()
    expect(onSolo).not.toHaveBeenCalled()
    expect(onMute).not.toHaveBeenCalled()
  })
  it('菜单逃出卡片裁切并复用主题令牌，打开时卡片控件不会因离开卡片而消失', () => {
    const css = readFileSync('src/renderer/src/styles.css', 'utf8')
    const rule = /^\.volume-action-menu \{[^}]+\}/m.exec(css)![0]
    expect(rule).toContain('position: fixed')
    expect(rule).toContain('background: var(--panel)')
    expect(rule).toContain('border: 1px solid var(--border-strong)')
    expect(css).toContain(".live-tile:has(.volume-control > [aria-expanded='true']) .tile-chrome")
  })
})

describe('声音菜单边界避让', () => {
  it('正常显示在按钮下方，靠右时在窗口内左移', () => {
    expect(volumeMenuPosition(rect(300, 380, 26, 26), { width: 900, height: 620 }, 190, 44)).toEqual({ x: 300, y: 412 })
    expect(volumeMenuPosition(rect(870, 380, 26, 26), { width: 900, height: 620 }, 190, 44)).toEqual({ x: 702, y: 412 })
  })
  it('靠底部先侧移避开按钮和滑条，右侧不足换左，极窄时才向上放置', () => {
    expect(volumeMenuPosition(rect(300, 582, 26, 26), { width: 900, height: 620 }, 190, 44)).toEqual({ x: 332, y: 564 })
    expect(volumeMenuPosition(rect(850, 582, 26, 26), { width: 900, height: 620 }, 190, 44)).toEqual({ x: 654, y: 564 })
    expect(volumeMenuPosition(rect(90, 582, 26, 26), { width: 230, height: 620 }, 190, 44)).toEqual({ x: 32, y: 532 })
  })
})
