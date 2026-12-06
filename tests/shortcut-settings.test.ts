import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { ReactElement } from 'react'
import { defaultShortcuts, type ShortcutBinding } from '../src/shared/shortcuts'

const test = vi.hoisted(() => ({ values: [] as unknown[], cursor: 0, binding: null as any, setShortcut: vi.fn() }))
vi.mock('react', async original => ({
  ...await original<typeof import('react')>(),
  useState: (initial: unknown) => {
    const index = test.cursor++
    if (!(index in test.values)) test.values[index] = initial
    return [test.values[index], (value: unknown) => { test.values[index] = value }]
  }
}))
vi.mock('../src/renderer/src/store', () => ({ useBoard: (selector: (state: any) => unknown) => selector({ shortcuts: { toggleSidebar: test.binding }, setShortcut: test.setShortcut }) }))
import { ShortcutSettings } from '../src/renderer/src/ShortcutSettings'

type Element = ReactElement<any>
function descendants(element: Element): Element[] {
  return [element, ...[element.props.children].flat(Infinity).filter(child => child && typeof child === 'object').flatMap(descendants)]
}
function render() {
  test.cursor = 0
  const elements = descendants(ShortcutSettings() as Element)
  return {
    recorder: elements.find(element => element.props.className?.startsWith('shortcut-recorder'))!.props,
    reset: elements.find(element => element.props.hint === '恢复默认')!.props,
    message: elements.find(element => element.props.id === 'shortcut-record-message')!.props
  }
}
function key(code: string, patch = {}) {
  return { nativeEvent: { code, ctrlKey: true, altKey: false, shiftKey: false, metaKey: false, ...patch }, preventDefault: vi.fn(), stopPropagation: vi.fn() } as any
}
beforeEach(() => {
  test.values = []; test.cursor = 0; test.binding = defaultShortcuts().toggleSidebar
  test.setShortcut.mockReset().mockImplementation((_id: string, value: ShortcutBinding) => { test.binding = value })
})
afterEach(() => { test.values = [] })

describe('快捷键面板录入和恢复', () => {
  it('点击键位录入，自定义成功后显示新组合键且可逐项恢复默认', () => {
    let panel = render()
    expect(panel.recorder.children).toBe('Ctrl+B')
    expect(panel.reset.disabled).toBe(true)
    panel.recorder.onClick()
    panel = render()
    expect(panel.recorder['aria-pressed']).toBe(true)
    expect(panel.recorder.children).toBe('请按组合键…')
    const event = key('KeyJ', { shiftKey: true })
    panel.recorder.onKeyDown(event)
    expect(event.preventDefault).toHaveBeenCalled()
    expect(event.stopPropagation).toHaveBeenCalled()
    panel = render()
    expect(panel.recorder.children).toBe('Ctrl+Shift+J')
    expect(panel.recorder['aria-pressed']).toBe(false)
    expect(panel.reset.disabled).toBe(false)
    panel.reset.onClick()
    panel = render()
    expect(panel.recorder.children).toBe('Ctrl+B')
    expect(panel.reset.disabled).toBe(true)
  })
  it('冲突提示不覆盖已有绑定，Esc取消且不触发恢复或写入', () => {
    render().recorder.onClick()
    render().recorder.onKeyDown(key('KeyK'))
    let panel = render()
    expect(panel.message.role).toBe('alert')
    expect(panel.message.children).toContain('添加直播间')
    expect(panel.recorder['aria-pressed']).toBe(true)
    expect(test.setShortcut).not.toHaveBeenCalled()
    panel.recorder.onKeyDown(key('Escape'))
    panel = render()
    expect(panel.recorder['aria-pressed']).toBe(false)
    expect(panel.recorder.children).toBe('Ctrl+B')
    expect(panel.message.children).toBe('')
    expect(test.setShortcut).not.toHaveBeenCalled()
  })
  it('未录入时按键不改配置，Tab与失焦取消录入且保留导航行为', () => {
    const idle = key('KeyJ')
    render().recorder.onKeyDown(idle)
    expect(idle.preventDefault).not.toHaveBeenCalled()
    render().recorder.onClick()
    const tab = key('Tab')
    render().recorder.onKeyDown(tab)
    expect(tab.preventDefault).not.toHaveBeenCalled()
    expect(render().recorder['aria-pressed']).toBe(false)
    render().recorder.onClick()
    render().recorder.onBlur()
    expect(render().recorder['aria-pressed']).toBe(false)
    expect(test.setShortcut).not.toHaveBeenCalled()
  })
})
