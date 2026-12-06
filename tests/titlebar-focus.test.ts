import { afterEach, describe, expect, it, vi } from 'vitest'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { restorePanelFocus, titlebarFocusEvents } from '../src/renderer/src/panel-focus'

afterEach(() => vi.unstubAllGlobals())
function button() {
  const dataset: Record<string, string> = {}
  return { dataset, focus: vi.fn(), closest: vi.fn() }
}
function toolbar(target: ReturnType<typeof button>, inside = true) {
  const child = { closest: vi.fn(() => target) }
  return { target: child as unknown as EventTarget, currentTarget: { contains: vi.fn(() => inside) } as unknown as HTMLElement }
}

describe('右上角按钮的输入来源与返回焦点', () => {
  it('鼠标按下在focus前记录，覆盖普通操作按钮、添加入口和窗口控制', () => {
    for (const _label of ['全部静音', '全部播放', '添加直播间', '最小化窗口', '最大化窗口']) {
      const target = button(), event = toolbar(target)
      titlebarFocusEvents.onPointerDownCapture(event)
      expect(target.dataset).toMatchObject({ focusManaged: '', panelInput: 'pointer', focusReturn: 'pointer' })
      expect(event.target && (event.target as any).closest).toHaveBeenCalledWith('button')
      titlebarFocusEvents.onClickCapture({ ...event, detail: 1 })
      expect(target.dataset.focusReturn).toBe('pointer')
      expect(target.focus).not.toHaveBeenCalled() // 不靠强行blur或阻止默认点击来隐藏焦点
    }
  })
  it('从输入框或菜单回来后鼠标点击不继承键盘强调，下一次键盘操作仍正常提示焦点', () => {
    const target = button(), event = toolbar(target)
    titlebarFocusEvents.onKeyDownCapture(event)
    expect(target.dataset.panelInput).toBe('keyboard')
    expect(target.dataset.focusReturn).toBeUndefined()
    titlebarFocusEvents.onPointerDownCapture(event)
    expect(target.dataset.focusReturn).toBe('pointer')
    target.dataset.suppressHint = 'true'
    titlebarFocusEvents.onPointerMoveCapture(event)
    expect(target.dataset.suppressHint).toBeUndefined()
    expect(target.dataset.focusReturn).toBe('pointer')
    titlebarFocusEvents.onKeyDownCapture(event)
    expect(target.dataset.focusReturn).toBeUndefined()
    expect(target.dataset.panelInput).toBe('keyboard')
    titlebarFocusEvents.onClickCapture({ ...event, detail: 0 })
    expect(target.dataset.focusReturn).toBeUndefined()
  })
  it('添加弹窗返回保留原按钮焦点，但鼠标路径不重开提示/强调，失焦清理临时标记', () => {
    const target = button(), event = toolbar(target)
    titlebarFocusEvents.onPointerDownCapture(event)
    restorePanelFocus(target, 'pointer')
    expect(target.focus).toHaveBeenCalledWith({ preventScroll: true })
    expect(target.dataset.suppressHint).toBe('true')
    expect(target.dataset.focusReturn).toBe('pointer')
    titlebarFocusEvents.onBlurCapture(event)
    expect(target.dataset.suppressHint).toBeUndefined()
    expect(target.dataset.focusReturn).toBeUndefined()
    // 入口失焦后仍知道它是受管顶栏按钮，键盘返回可显示焦点。
    restorePanelFocus(target, 'keyboard')
    expect(target.dataset.suppressHint).toBe('true')
    expect(target.dataset.focusReturn).toBeUndefined()
  })
  it('空白标题区、无按钮目标或外部元素不被修改', () => {
    const target = button(), outside = toolbar(target, false)
    titlebarFocusEvents.onPointerDownCapture(outside)
    expect(target.dataset).toEqual({})
    const root = { contains: () => false } as unknown as HTMLElement
    expect(() => titlebarFocusEvents.onPointerDownCapture({ target: null, currentTarget: root })).not.toThrow()
    expect(() => titlebarFocusEvents.onKeyDownCapture({ target: {} as EventTarget, currentTarget: root })).not.toThrow()
    expect(target.focus).not.toHaveBeenCalled()
  })
  it('样式仅抑制鼠标来源焦点框，键盘焦点规则与添加按钮原底色保持', () => {
    const css = readFileSync(resolve('src/renderer/src/styles.css'), 'utf8')
    expect(css).toContain(".titlebar button[data-focus-return='pointer']:focus-visible { box-shadow: none; border-color: transparent; }")
    expect(css).toContain(".titlebar .titlebar-add[data-focus-return='pointer']:focus-visible { border-color: var(--accent); }")
    expect(css).toContain("button:focus-visible, input:focus-visible, [role='combobox']:focus-visible { box-shadow: var(--focus); border-color: var(--accent); }")
    expect(css).not.toMatch(/\.titlebar button:focus-visible\s*\{\s*box-shadow:\s*none/)
  })
})
