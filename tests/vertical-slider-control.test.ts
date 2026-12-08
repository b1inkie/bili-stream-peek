import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { readFileSync } from 'node:fs'
import type { ReactElement } from 'react'

const hooks = vi.hoisted(() => ({ values: [] as any[], refs: [] as { current: any }[], index: 0, refIndex: 0, effects: [] as { fn: () => void | (() => void); deps?: unknown[] }[] }))
vi.mock('react', async original => ({ ...await original<typeof import('react')>(),
  useState: (initial: unknown) => { const index = hooks.index++; if (!(index in hooks.values)) hooks.values[index] = initial; return [hooks.values[index], (value: unknown) => { hooks.values[index] = value }] },
  useRef: (current: unknown) => { const index = hooks.refIndex++; hooks.refs[index] ||= { current }; return hooks.refs[index] },
  useEffect: (fn: () => void | (() => void), deps?: unknown[]) => hooks.effects.push({ fn, deps }), useId: () => 'test-slider'
}))
import { VerticalSliderControl } from '../src/renderer/src/VerticalSliderControl'
type Element = ReactElement<any>
const nodes = (element: Element): Element[] => [element, ...[element.props.children].flat(Infinity).filter(child => child && typeof child === 'object').flatMap(nodes)]
class FakeNode {}
let active: any, hit: any, button: any, slider: any, root: any, opened: boolean, hidden: boolean
let lastDeps: (unknown[] | undefined)[], cleanups: (void | (() => void))[]
const change = vi.fn(), click = vi.fn(), openChange = vi.fn((value: boolean) => { opened = value })
const events = new Map<string, (event: any) => void>(), windowEvents = new Map<string, () => void>(), frames = new Map<number, () => void>()
let frame = 0
function render() {
  hooks.index = 0; hooks.refIndex = 0; hooks.effects = []
  const tree = VerticalSliderControl({ label: '固定弹幕面板常显', sliderLabel: '未固定时显示时长', min: 1, max: 60, value: 15, suffix: '秒', icon: null, onClick: click, onChange: change, pressed: false, open: opened, onOpenChange: openChange }) as Element
  const elements = nodes(tree)
  tree.props.ref.current = root
  const trigger = elements.find(element => element.type === 'button')!
  trigger.props.ref.current = button
  const input = elements.find(element => element.type === 'input')
  hooks.refs[2].current = input ? slider : null
  if (input) input.props.ref.current = slider
  for (const [index, effect] of hooks.effects.entries()) {
    if (!lastDeps[index] || !effect.deps || effect.deps.some((dep, i) => !Object.is(dep, lastDeps[index]?.[i]))) {
      cleanups[index]?.(); cleanups[index] = effect.fn(); lastDeps[index] = effect.deps
    }
  }
  return { root: tree.props, button: trigger.props, slider: input?.props }
}
function key(name: string, target = button) { return { key: name, target, preventDefault: vi.fn(), stopPropagation: vi.fn() } }
function runFrames() { for (const [id, callback] of frames) { frames.delete(id); callback() } }
beforeEach(() => {
  vi.useFakeTimers(); hooks.values = []; hooks.refs = []; hooks.index = 0; hooks.refIndex = 0; hooks.effects = []; active = null; hit = null; opened = false; hidden = false; lastDeps = []; cleanups = []
  events.clear(); windowEvents.clear(); frames.clear(); frame = 0; click.mockClear(); change.mockClear(); openChange.mockClear()
  button = Object.assign(new FakeNode(), { focus: vi.fn(() => { active = button }), getBoundingClientRect: () => ({ bottom: 36 }) })
  slider = Object.assign(new FakeNode(), { focus: vi.fn(() => { active = slider }) })
  root = { contains: (target: unknown) => target === button || target === slider, closest: () => ({ getBoundingClientRect: () => ({ bottom: 230 }) }) }
  vi.stubGlobal('Node', FakeNode)
  vi.stubGlobal('document', { get activeElement() { return active }, get hidden() { return hidden }, elementFromPoint: () => hit, addEventListener: (name: string, callback: (event: any) => void) => events.set(name, callback), removeEventListener: (name: string) => events.delete(name) })
  vi.stubGlobal('window', { addEventListener: (name: string, callback: () => void) => windowEvents.set(name, callback), removeEventListener: (name: string) => windowEvents.delete(name) })
  vi.stubGlobal('requestAnimationFrame', (callback: () => void) => { frames.set(++frame, callback); return frame })
  vi.stubGlobal('cancelAnimationFrame', (id: number) => frames.delete(id))
})
afterEach(() => { cleanups.forEach(cleanup => cleanup?.()); vi.useRealTimers(); vi.unstubAllGlobals() })
describe('共享标题栏竖条控件', () => {
  it('悬停展开有界竖条，点击只切换固定，调节只更改数值', () => {
    let view = render()
    expect(view.slider).toBeUndefined()
    view.root.onPointerEnter(); view = render()
    expect(view.slider).toMatchObject({ min: 1, max: 60, step: 1, value: 15, 'aria-label': '未固定时显示时长', 'aria-orientation': 'vertical', 'aria-valuetext': '15秒' })
    expect(click).not.toHaveBeenCalled()
    view.button.onClick(); expect(click).toHaveBeenCalledTimes(1)
    view.slider.onChange({ target: { value: '60' } }); expect(change).toHaveBeenCalledExactlyOnceWith(60)
    expect(render().button['aria-expanded']).toBe(true)
  })
  it('键盘聚焦展开，方向键进入滑条，Escape关闭且恢复焦点而不再次展开', () => {
    active = button; render().root.onFocusCapture()
    const view = render(), down = key('ArrowDown')
    view.root.onKeyDownCapture(); view.root.onKeyDown(down); render(); runFrames()
    expect(down.preventDefault).toHaveBeenCalled(); expect(slider.focus).toHaveBeenCalledWith({ preventScroll: true })
    const escape = key('Escape', slider)
    view.slider.onKeyDown(escape)
    expect(escape.stopPropagation).not.toHaveBeenCalled()
    view.root.onKeyDown(escape)
    expect(button.focus).toHaveBeenCalledWith({ preventScroll: true })
    expect(render().slider).toBeUndefined()
    render().root.onFocusCapture()
    expect(render().slider).toBeUndefined()
    render().root.onFocusCapture()
    expect(render().slider).toBeDefined()
  })
  it('鼠标焦点残留不阻止离开关闭；移入浮层取消延迟，不闪退', () => {
    render().root.onPointerEnter(); let view = render()
    view.root.onPointerDownCapture(); active = button; view.root.onFocusCapture(); view.button.onClick()
    view.root.onPointerLeave(); vi.advanceTimersByTime(100)
    render().root.onPointerEnter(); vi.advanceTimersByTime(200)
    expect(render().slider).toBeDefined()
    render().root.onPointerLeave(); vi.advanceTimersByTime(151)
    expect(render().slider).toBeUndefined()
    expect(active).toBe(button)
  })
  it('拖动期间不关闭，指针捕获在外部释放后关闭，即使滑条仍有DOM焦点', () => {
    render().root.onPointerEnter(); const view = render()
    view.root.onPointerDownCapture(); active = slider; view.slider.onPointerDown(); view.root.onPointerLeave()
    vi.advanceTimersByTime(200); expect(render().slider).toBeDefined()
    hit = new FakeNode(); events.get('pointerup')!({ clientX: 900, clientY: 900 })
    vi.advanceTimersByTime(151)
    expect(render().slider).toBeUndefined()
    expect(active).toBe(slider)
  })
  it('键盘在滑条操作时移开鼠标仍保持，失焦或外部点击关闭', () => {
    active = button; render().root.onFocusCapture(); let view = render()
    view.root.onKeyDownCapture(); active = slider; view.root.onPointerLeave()
    vi.advanceTimersByTime(500); expect(render().slider).toBeDefined()
    render().root.onBlurCapture({ relatedTarget: null }); expect(render().slider).toBeUndefined()
    render().root.onPointerEnter(); view = render()
    events.get('pointerdown')!({ target: new FakeNode() })
    expect(render().slider).toBeUndefined()
    expect(change).not.toHaveBeenCalled()
  })
  it.each(['window-blur', 'pointercancel', 'visibilitychange'])('%s强制清理展开状态和拖动标记，再移入可正常关闭', reason => {
    render().root.onPointerEnter(); let view = render()
    view.root.onPointerDownCapture(); view.slider.onPointerDown()
    if (reason === 'window-blur') windowEvents.get('blur')!()
    else { hidden = true; events.get(reason)!({}) }
    expect(render().slider).toBeUndefined()
    render().root.onPointerEnter(); view = render(); view.root.onPointerLeave()
    vi.advanceTimersByTime(151); expect(render().slider).toBeUndefined()
  })
  it('小卡片自动缩短竖条；卸载取消关闭计时、焦点帧及全部监听', () => {
    root.closest = () => ({ getBoundingClientRect: () => ({ bottom: 158 }) })
    render().root.onPointerEnter(); const view = render()
    expect(view.slider.style.height).toBe(42)
    view.root.onKeyDown(key('ArrowDown')); expect(frames.size).toBe(1)
    view.root.onPointerLeave()
    cleanups.forEach(cleanup => cleanup?.()); cleanups = []
    expect(events.size).toBe(0); expect(windowEvents.size).toBe(0); expect(frames.size).toBe(0)
    openChange.mockClear(); vi.advanceTimersByTime(200)
    expect(openChange).not.toHaveBeenCalled()
  })
  it('浮层与按钮共用中心轴，标题栏按钮宽度不受全局min-width挤偏，空隙有指针桥接', () => {
    const css = readFileSync('src/renderer/src/styles.css', 'utf8')
    const popover = /^\.vertical-slider-popover \{[^}]+\}/m.exec(css)![0]
    expect(popover).toContain('left: 50%'); expect(popover).toContain('transform: translateX(-50%)')
    expect(popover).not.toMatch(/right:/)
    expect(css).toMatch(/\.comment-panel-toolbar \.icon-button \{[^}]*width: 26px; min-width: 26px;/)
    expect(css).toMatch(/\.vertical-slider-popover::before \{[^}]*top: -5px;[^}]*height: 5px;/)
  })
})
