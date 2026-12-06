import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { ReactElement } from 'react'
import { arrangementOptions, type ArrangementGap } from '../src/shared/arrangement'

const hooks = vi.hoisted(() => ({ states: [] as unknown[], refs: [] as { current: any }[], stateIndex: 0, refIndex: 0, effects: [] as (() => void | (() => void))[] }))
vi.mock('react', async original => ({
  ...await original<typeof import('react')>(),
  useState: (initial: unknown) => {
    const index = hooks.stateIndex++
    if (!(index in hooks.states)) hooks.states[index] = initial
    return [hooks.states[index], (value: unknown) => { hooks.states[index] = value }]
  },
  useRef: (current: unknown) => { const index = hooks.refIndex++; hooks.refs[index] ||= { current }; return hooks.refs[index] },
  useEffect: (callback: () => void | (() => void)) => hooks.effects.push(callback),
  useId: () => 'arrange-menu-test'
}))
import { ArrangeControl } from '../src/renderer/src/ArrangeControl'

type Element = ReactElement<any>
function nodes(element: Element): Element[] {
  return [element, ...[element.props.children].flat(Infinity).filter(child => child && typeof child === 'object').flatMap(nodes)]
}
class FakeNode {}
const events = new Map<string, (event: any) => void>(), cleanups: (() => void)[] = []
const onArrange = vi.fn()
let active: unknown, items: any[], button: any, root: any
beforeEach(() => {
  hooks.states = []; hooks.refs = []; hooks.stateIndex = 0; hooks.refIndex = 0; hooks.effects = []
  events.clear(); onArrange.mockReset(); active = null
  button = { dataset: {}, focus: vi.fn(() => { active = button }) }
  items = arrangementOptions.map(() => ({ focus: vi.fn(function(this: unknown) { active = this }) }))
  root = { contains: (target: unknown) => target === button || items.includes(target), querySelectorAll: () => items }
  vi.stubGlobal('Node', FakeNode)
  vi.stubGlobal('window', { addEventListener: (name: string, callback: (event: any) => void) => events.set('window:' + name, callback), removeEventListener: (name: string) => events.delete('window:' + name) })
  vi.stubGlobal('document', { get activeElement() { return active }, addEventListener: (name: string, callback: (event: any) => void) => events.set(name, callback), removeEventListener: (name: string) => events.delete(name) })
  vi.stubGlobal('requestAnimationFrame', (callback: () => void) => { callback(); return 1 })
})
afterEach(() => { cleanups.splice(0).forEach(cleanup => cleanup()); vi.unstubAllGlobals() })
function render(disabled = false, gap: ArrangementGap = 8) {
  hooks.stateIndex = 0; hooks.refIndex = 0; hooks.effects = []
  const tree = ArrangeControl({ gap, disabled, onArrange }) as Element
  const elements = nodes(tree)
  tree.props.ref.current = root
  const trigger = elements.find(element => element.props['aria-label'] === '自动排列')!
  trigger.props.ref.current = button
  return { root: tree.props, trigger: trigger.props, title: elements.find(element => element.props.className === 'arrange-menu-title'), menu: elements.find(element => element.props.role === 'menu'), options: elements.filter(element => element.props.role === 'menuitemradio').map(element => element.props) }
}
function effects() { for (const effect of hooks.effects) { const cleanup = effect(); if (cleanup) cleanups.push(cleanup) } }
function key(value: string) { return { key: value, preventDefault: vi.fn() } }

describe('顶栏聚焦排列菜单', () => {
  it('鼠标进入或键盘聚焦只展开，显示标题和恰好3个选项，点击选项才提交', () => {
    let view = render()
    expect(view.options).toHaveLength(0)
    view.root.onPointerEnter()
    view = render()
    expect(view.menu?.props['aria-label']).toBe('排列方式')
    expect(view.title?.props.children).toBe('自动排列')
    expect(view.trigger['aria-expanded']).toBe(true)
    expect(view.options).toHaveLength(3)
    expect(view.options.map(option => option['aria-checked'])).toEqual([false, true, false])
    expect(view.options.map(option => option.children[0].props.children)).toEqual(['无缝贴合', '紧凑间距', '宽松间距'])
    expect(onArrange).not.toHaveBeenCalled()
    view.options[0].onClick()
    expect(onArrange).toHaveBeenCalledExactlyOnceWith(0)
    expect(render().menu).toBeUndefined()
    expect(button.focus).toHaveBeenCalledWith({ preventScroll: true })
    render().trigger.onFocus()
    expect(render().menu).toBeUndefined() // 自动恢复焦点不重开
    active = null
    render().root.onPointerEnter()
    expect(render().menu).toBeDefined()
  })
  it.each([0, 8, 20] as const)('点击按钮直接应用当前所选的%spx方式，悬停和聚焦不排列', gap => {
    let view = render(false, gap)
    view.root.onPointerEnter()
    view.trigger.onFocus()
    expect(onArrange).not.toHaveBeenCalled()
    view = render(false, gap)
    expect(view.options.map(option => option['aria-checked'])).toEqual(arrangementOptions.map(option => option.gap === gap))
    active = button
    view.trigger.onClick()
    expect(onArrange).toHaveBeenCalledExactlyOnceWith(gap)
    expect(render(false, gap).menu).toBeUndefined()
    expect(button.focus).not.toHaveBeenCalled()
    render(false, gap).root.onPointerEnter()
    expect(render(false, gap).title?.props.children).toBe('自动排列')
    expect(onArrange).toHaveBeenCalledTimes(1)
  })
  it('鼠标移入菜单不会关闭，移开/失焦关闭且不排列', () => {
    render().trigger.onFocus()
    let view = render()
    active = items[1]
    view.root.onPointerLeave()
    expect(render().menu).toBeDefined()
    active = null
    view = render()
    view.root.onPointerLeave()
    expect(render().menu).toBeUndefined()
    render().root.onPointerEnter()
    render().root.onBlurCapture({ relatedTarget: new FakeNode() })
    expect(render().menu).toBeUndefined()
    expect(onArrange).not.toHaveBeenCalled()
  })
  it('方向键/Home/End可浏览，Esc和外部点击关闭，恢复焦点不重新挂起', () => {
    let view = render()
    view.trigger.onFocus(); view = render(); effects()
    view.root.onKeyDown(key('ArrowDown'))
    expect(active).toBe(items[1])
    view.root.onKeyDown(key('ArrowDown')); expect(active).toBe(items[2])
    view.root.onKeyDown(key('ArrowDown')); expect(active).toBe(items[0])
    view.root.onKeyDown(key('End')); expect(active).toBe(items[2])
    view.root.onKeyDown(key('Home')); expect(active).toBe(items[0])
    const escape = { key: 'Escape', preventDefault: vi.fn(), stopPropagation: vi.fn() }
    events.get('keydown')!(escape)
    expect(escape.preventDefault).toHaveBeenCalled()
    expect(escape.stopPropagation).toHaveBeenCalled()
    expect(render().menu).toBeUndefined()
    expect(active).toBe(button)
    render().trigger.onFocus()
    expect(render().menu).toBeUndefined()
    active = null
    render().root.onPointerEnter(); view = render(); effects()
    events.get('pointerdown')!({ target: new FakeNode() })
    expect(render().menu).toBeUndefined()
    expect(onArrange).not.toHaveBeenCalled()
  })
  it('鼠标选项后返回触发器不留强调，键盘选项/Esc返回仍保留键盘焦点语义', () => {
    let view = render()
    view.root.onPointerEnter(); view = render()
    view.root.onPointerDownCapture()
    active = items[0]
    view.root.onClickCapture({ detail: 1 })
    view.options[0].onClick()
    expect(button.dataset.focusManaged).toBe('')
    expect(button.dataset.focusReturn).toBe('pointer')
    expect(button.dataset.suppressHint).toBe('true')
    expect(active).toBe(button)
    render().trigger.onFocus()
    expect(render().menu).toBeUndefined()
    // 随后改为键盘浏览，不能遗留上一次鼠标操作的焦点抑制。
    view = render(); view.trigger.onFocus(); view = render(); effects()
    view.root.onKeyDown(key('ArrowDown'))
    expect(button.dataset.focusReturn).toBeUndefined()
    view.root.onClickCapture({ detail: 0 })
    view.options[1].onClick()
    expect(button.dataset.focusReturn).toBeUndefined()
    expect(button.dataset.panelInput).toBe('keyboard')
    expect(render().menu).toBeUndefined()
    render().root.onPointerEnter(); view = render(); effects()
    view.root.onPointerDownCapture()
    active = items[2]
    events.get('keydown')!({ key: 'Escape', preventDefault() {}, stopPropagation() {} })
    expect(button.dataset.focusReturn).toBeUndefined()
    expect(button.dataset.panelInput).toBe('keyboard')
    expect(render().menu).toBeUndefined()
  })
  it('空画布禁用，不因悬停/点击/焦点或按键展开，无排列副作用', () => {
    let view = render(true)
    view.root.onPointerEnter(); view.trigger.onClick(); view.trigger.onFocus()
    view.root.onKeyDown(key('ArrowDown'))
    view = render(true)
    expect(view.trigger.disabled).toBe(true)
    expect(view.trigger['aria-expanded']).toBe(false)
    expect(view.menu).toBeUndefined()
    expect(onArrange).not.toHaveBeenCalled()
  })
})
