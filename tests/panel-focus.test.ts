import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { ReactElement } from 'react'
import { clearReturnedPanelFocus, restorePanelFocus } from '../src/renderer/src/panel-focus'

const hooks = vi.hoisted(() => ({ states: [] as unknown[], refs: [] as { current: any }[], stateCursor: 0, refCursor: 0 }))
vi.mock('react', async original => ({
  ...await original<typeof import('react')>(),
  useState: (initial: unknown) => {
    const index = hooks.stateCursor++
    if (!(index in hooks.states)) hooks.states[index] = initial
    return [hooks.states[index], (value: unknown) => { hooks.states[index] = value }]
  },
  useRef: (current: unknown) => {
    const index = hooks.refCursor++
    hooks.refs[index] ||= { current }
    return hooks.refs[index]
  },
  useEffect: vi.fn()
}))
import { ActivityPanelButton, Hint, Modal } from '../src/renderer/src/ui'

type Element = ReactElement<any>
function descendants(element: Element): Element[] {
  return [element, ...[element.props.children].flat(Infinity).filter(child => child && typeof child === 'object').flatMap(descendants)]
}
function renderHint(disabled = false) {
  hooks.stateCursor = 0; hooks.refCursor = 0
  return Hint({ label: '设置', children: null, disabled }) as Element
}
function target(input = 'pointer', panel = true) {
  const dataset: Record<string, string> = { ...(panel ? { panelTrigger: '' } : {}), panelInput: input }
  return { dataset, focus: vi.fn(), isConnected: true }
}
beforeEach(() => { hooks.states = []; hooks.refs = []; hooks.stateCursor = 0; hooks.refCursor = 0 })
afterEach(() => vi.unstubAllGlobals())

describe('活动栏面板返回状态', () => {
  it('鼠标打开后返回焦点但不产生提示和强调，重新交互才清除抑制', () => {
    const trigger = target()
    restorePanelFocus(trigger, 'pointer')
    expect(trigger.focus).toHaveBeenCalledWith({ preventScroll: true })
    expect(trigger.dataset.suppressHint).toBe('true')
    expect(trigger.dataset.focusReturn).toBe('pointer')
    clearReturnedPanelFocus(trigger)
    expect(trigger.dataset.suppressHint).toBeUndefined()
    expect(trigger.dataset.focusReturn).toBeUndefined()
  })
  it('键盘返回仍保留焦点可见性，但同样不自动重开提示；普通弹窗不受影响', () => {
    const trigger = target('keyboard')
    trigger.dataset.focusReturn = 'pointer'
    restorePanelFocus(trigger, 'keyboard')
    expect(trigger.dataset.suppressHint).toBe('true')
    expect(trigger.dataset.focusReturn).toBeUndefined()
    expect(trigger.focus).toHaveBeenCalledTimes(1)
    const other = target('keyboard', false)
    restorePanelFocus(other, 'pointer')
    expect(other.dataset.suppressHint).toBeUndefined()
    expect(other.dataset.focusReturn).toBeUndefined()
    expect(other.focus).toHaveBeenCalledTimes(1)
    expect(() => restorePanelFocus(null, 'pointer')).not.toThrow()
  })
  it('三个入口复用相同行为，面板打开禁用提示，点击关闭后没有选中强调', () => {
    for (const label of ['快捷键', '设置', '关于']) {
      const click = vi.fn()
      const opened = ActivityPanelButton({ label, open: true, children: null, onClick: click }) as Element
      expect(opened.props.disabled).toBe(true)
      const button = opened.props.children.props
      expect(button.className).toContain('is-active')
      const trigger = target()
      button.onClick({ currentTarget: trigger, detail: 1 })
      expect(trigger.dataset.panelInput).toBe('pointer')
      button.onClick({ currentTarget: trigger, detail: 0 })
      expect(trigger.dataset.panelInput).toBe('keyboard')
      expect(click).toHaveBeenCalledTimes(2)
      restorePanelFocus(trigger, 'pointer')
      button.onPointerMove({ currentTarget: trigger })
      expect(trigger.dataset.suppressHint).toBeUndefined()
      button.onKeyDown({ currentTarget: trigger })
      expect(trigger.dataset.focusReturn).toBeUndefined()
      button.onBlur({ currentTarget: trigger })
      expect(trigger.dataset.focusReturn).toBeUndefined()
      const closed = ActivityPanelButton({ label, open: false, children: null }) as Element
      expect(closed.props.disabled).toBe(false)
      expect(closed.props.children.props.className).not.toContain('is-active')
    }
  })
  it('Tooltip拒绝恢复焦点造成的打开请求，下一次主动悬停可以再次显示', () => {
    const trigger = target()
    let hint = renderHint()
    hooks.refs[0].current = trigger
    restorePanelFocus(trigger, 'pointer')
    hint.props.onOpenChange(true)
    hint = renderHint()
    expect(hint.props.open).toBe(false)
    const activity = ActivityPanelButton({ label: '设置', open: false, children: null }) as Element
    activity.props.children.props.onPointerMove({ currentTarget: trigger })
    hint.props.onOpenChange(true)
    hint = renderHint()
    expect(hint.props.open).toBe(true)
    hint.props.onOpenChange(false)
    hint = renderHint(true)
    hint.props.onOpenChange(true)
    expect(renderHint(true).props.open).toBe(false)
  })
  it('输入提示显式支持鼠标/键盘focus，点击默认关闭不能立即吞掉聚焦提示；blur与Escape正常关闭', () => {
    const render = () => { hooks.stateCursor = 0; hooks.refCursor = 0; return Hint({ label: '账号额度与发送状态', children: null, showOnFocus: true }) as Element }
    let hint = render()
    const trigger = () => descendants(hint).find(element => typeof element.props.onFocus === 'function')!
    trigger().props.onFocus()
    hint.props.onOpenChange(false) // Radix鼠标按下会请求关闭，输入焦点仍应展示说明。
    hint = render(); expect(hint.props.open).toBe(true)
    trigger().props.onBlur(); hint = render(); expect(hint.props.open).toBe(false)
    trigger().props.onFocus(); hint = render()
    descendants(hint).find(element => typeof element.props.onEscapeKeyDown === 'function')!.props.onEscapeKeyDown()
    hint = render(); expect(hint.props.open).toBe(false)
  })
  it('指针专属提示忽略focus和Radix打开请求，悬停延迟显示；点击后仍可显示，移开即关闭', () => {
    vi.useFakeTimers()
    try {
      const render = () => { hooks.stateCursor = 0; hooks.refCursor = 0; return Hint({ label: '发送信息', children: null, hoverOnly: true, delayDuration: 150 }) as Element }
      let hint = render()
      const trigger = () => descendants(hint).find(element => typeof element.props.onPointerEnter === 'function')!
      expect(trigger().props.onFocus).toBeUndefined()
      hint.props.onOpenChange(true)
      expect(render().props.open).toBe(false)
      trigger().props.onPointerEnter({ pointerType: 'mouse' })
      vi.advanceTimersByTime(149); hint = render(); expect(hint.props.open).toBe(false)
      vi.advanceTimersByTime(1); hint = render(); expect(hint.props.open).toBe(true)
      hint.props.onOpenChange(false) // 点击输入框的默认关闭不应让仍悬停的指针失去提示。
      hint = render(); expect(hint.props.open).toBe(true)
      trigger().props.onPointerLeave()
      hint = render(); expect(hint.props.open).toBe(false)
      hint.props.onOpenChange(true) // 输入框仍聚焦也不能重新打开。
      expect(render().props.open).toBe(false)
    } finally { vi.clearAllTimers(); vi.useRealTimers() }
  })
  it('指针移开取消尚未执行的悬停，触摸不打开；Esc关闭后不会因残留焦点复现', () => {
    vi.useFakeTimers()
    try {
      const render = () => { hooks.stateCursor = 0; hooks.refCursor = 0; return Hint({ label: '发送信息', children: null, hoverOnly: true, showOnFocus: true, delayDuration: 150 }) as Element }
      let hint = render()
      const trigger = () => descendants(hint).find(element => typeof element.props.onPointerEnter === 'function')!
      expect(trigger().props.onFocus).toBeUndefined() // hoverOnly优先，不改变其他提示的focus语义。
      trigger().props.onPointerEnter({ pointerType: 'touch' })
      vi.advanceTimersByTime(200); expect(render().props.open).toBe(false)
      trigger().props.onPointerEnter({ pointerType: 'mouse' }); trigger().props.onPointerLeave()
      vi.advanceTimersByTime(200); expect(render().props.open).toBe(false)
      trigger().props.onPointerEnter({ pointerType: 'pen' }); vi.advanceTimersByTime(150)
      hint = render(); expect(hint.props.open).toBe(true)
      descendants(hint).find(element => typeof element.props.onEscapeKeyDown === 'function')!.props.onEscapeKeyDown()
      hint.props.onOpenChange(true)
      hint = render(); expect(hint.props.open).toBe(false)
      trigger().props.onPointerLeave(); trigger().props.onPointerEnter({ pointerType: 'mouse' })
      vi.advanceTimersByTime(150); hint = render(); expect(hint.props.open).toBe(true)
      trigger().props.onPointerCancel()
      expect(render().props.open).toBe(false)
    } finally { vi.clearAllTimers(); vi.useRealTimers() }
  })
  it.each(['pointer', 'keyboard'] as const)('Modal %s 关闭仍恢复原入口，并在focus事件前设置提示抑制', async input => {
    const trigger = target(input)
    vi.stubGlobal('document', { activeElement: trigger, querySelector: vi.fn() })
    const elements = descendants(Modal({ open: true, onOpenChange: vi.fn(), title: '设置', children: null }) as Element)
    const content = elements.find(element => element.props.onOpenAutoFocus)!.props
    content.onOpenAutoFocus()
    trigger.focus.mockImplementation(() => expect(trigger.dataset.suppressHint).toBe('true'))
    const event = { preventDefault: vi.fn() }
    content.onCloseAutoFocus(event)
    expect(event.preventDefault).toHaveBeenCalled()
    await Promise.resolve()
    expect(trigger.focus).toHaveBeenCalledWith({ preventScroll: true })
    expect(trigger.dataset.focusReturn).toBe(input === 'pointer' ? 'pointer' : undefined)
  })
  it('入口被热更新替换时按selector恢复新入口，而不是丢失键盘焦点', async () => {
    const old = target('pointer'), replacement = target()
    const querySelector = vi.fn(() => replacement)
    vi.stubGlobal('document', { activeElement: old, querySelector })
    const content = descendants(Modal({ open: true, onOpenChange: vi.fn(), title: '关于', restoreFocusSelector: '[data-about-trigger]', children: null }) as Element).find(element => element.props.onOpenAutoFocus)!.props
    content.onOpenAutoFocus()
    old.isConnected = false
    content.onCloseAutoFocus({ preventDefault() {} })
    await Promise.resolve()
    expect(querySelector).toHaveBeenCalledWith('[data-about-trigger]')
    expect(replacement.focus).toHaveBeenCalledTimes(1)
    expect(replacement.dataset.focusReturn).toBe('pointer')
    expect(old.focus).not.toHaveBeenCalled()
  })
})
