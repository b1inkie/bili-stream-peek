import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { ReactElement } from 'react'
import { defaultShortcuts, shortcutActions, type ShortcutBinding, type ShortcutId } from '../src/shared/shortcuts'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'

const test = vi.hoisted(() => ({ values: [] as unknown[], cursor: 0, settings: null as any, setShortcut: vi.fn() }))
vi.mock('react', async original => ({
  ...await original<typeof import('react')>(),
  useState: (initial: unknown) => {
    const index = test.cursor++
    if (!(index in test.values)) test.values[index] = initial
    return [test.values[index], (value: unknown) => { test.values[index] = value }]
  }
}))
vi.mock('../src/renderer/src/store', () => ({ useBoard: (selector: (state: any) => unknown) => selector({ shortcuts: test.settings, setShortcut: test.setShortcut }) }))
import { ShortcutSettingRow, ShortcutSettings } from '../src/renderer/src/ShortcutSettings'
import { Hint } from '../src/renderer/src/ui'

type Element = ReactElement<any>
function descendants(element: Element): Element[] {
  return [element, ...[element.props.children].flat(Infinity).filter(child => child && typeof child === 'object').flatMap(descendants)]
}
function render(id: ShortcutId = 'toggleSidebar') {
  test.cursor = 0
  const elements = descendants(ShortcutSettingRow({ id }) as Element)
  return {
    recorder: elements.find(element => element.props.className?.startsWith('shortcut-recorder'))!.props,
    reset: elements.find(element => element.props.hint === '恢复默认')!.props,
    message: elements.find(element => element.props.id === `shortcut-record-message-${id}`)?.props
  }
}
function key(code: string, patch = {}) {
  return { nativeEvent: { code, ctrlKey: true, altKey: false, shiftKey: false, metaKey: false, ...patch }, preventDefault: vi.fn(), stopPropagation: vi.fn() } as any
}
beforeEach(() => {
  test.values = []; test.cursor = 0; test.settings = defaultShortcuts()
  test.setShortcut.mockReset().mockImplementation((id: ShortcutId, value: ShortcutBinding) => { test.settings[id] = value })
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
    expect(panel.message).toBeUndefined()
    expect(panel.recorder['aria-describedby']).toBeUndefined()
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
  it('面板同时显示列表与激活卡片播放暂停，各条目有独立恢复默认', () => {
    const tree = ShortcutSettings() as Element
    const rows = descendants(tree).filter(element => element.type === ShortcutSettingRow)
    expect(rows.map(row => row.props.id)).toEqual(['toggleSidebar', 'togglePlayback'])
    const playback = render('togglePlayback')
    expect(playback.recorder.children).toBe('Space')
    expect(playback.recorder['aria-describedby']).toBeUndefined()
    expect(playback.message).toBeUndefined()
    expect(playback.reset.label).toBe('恢复播放/暂停激活卡片默认快捷键')
  })
  it('播放暂停键可自定义并逐项恢复Space，不能与列表快捷键相同', () => {
    let panel = render('togglePlayback')
    panel.recorder.onClick()
    render('togglePlayback').recorder.onKeyDown(key('KeyB'))
    panel = render('togglePlayback')
    expect(panel.message.children).toContain('展开/收起')
    expect(test.setShortcut).not.toHaveBeenCalled()
    panel.recorder.onKeyDown(key('KeyJ', { shiftKey: true }))
    panel = render('togglePlayback')
    expect(panel.recorder.children).toBe('Ctrl+Shift+J')
    expect(test.setShortcut).toHaveBeenLastCalledWith('togglePlayback', { code: 'KeyJ', ctrl: true, alt: false, shift: true, meta: false })
    panel.reset.onClick()
    panel = render('togglePlayback')
    expect(panel.recorder.children).toBe('Space')
    expect(test.settings.toggleSidebar).toEqual(defaultShortcuts().toggleSidebar)
    panel.recorder.onClick()
    render('togglePlayback').recorder.onKeyDown(key('Space', { ctrlKey: false }))
    expect(render('togglePlayback').recorder['aria-pressed']).toBe(false)
  })
  it('空闲行不保留提示占位，录入/错误时才挂载关联说明，取消后恢复紧凑行', () => {
    let panel = render()
    expect(panel.message).toBeUndefined()
    expect(panel.recorder['aria-describedby']).toBeUndefined()
    panel.recorder.onClick()
    panel = render()
    expect(panel.message.role).toBe('status')
    expect(panel.message.children).toBe('按下组合键设置，Esc 取消。')
    expect(panel.recorder['aria-describedby']).toBe('shortcut-record-message-toggleSidebar')
    panel.recorder.onKeyDown(key('KeyK'))
    panel = render()
    expect(panel.message.role).toBe('alert')
    panel.recorder.onBlur()
    panel = render()
    expect(panel.message).toBeUndefined()
    expect(panel.recorder['aria-describedby']).toBeUndefined()
  })
  it('只压缩快捷键列表的行高和按钮，不通过过小字体挤压，提示不设最小占位高度', () => {
    const css = readFileSync(resolve('src/renderer/src/styles.css'), 'utf8')
    expect(css).toMatch(/\.shortcut-setting \{ padding: 4px 0; \}/)
    expect(css).toMatch(/\.shortcut-setting-row \{[^}]*min-height: 32px;/)
    expect(css).toMatch(/\.shortcut-recorder \{[^}]*height: 28px;/)
    expect(css).toMatch(/\.shortcut-action-name \{[^}]*font-size: 13px;/)
    const message = /^\.shortcut-record-message \{[^}]+\}/m.exec(css)![0]
    expect(message).not.toContain('min-height')
    expect(message).toContain('margin: 4px 0 1px')
  })
  it('功能名称与键位提供50ms上下方提示，不遮挡当前行，录入时关闭避免干扰', () => {
    for (const action of shortcutActions) {
      test.values = []; test.cursor = 0
      let elements = descendants(ShortcutSettingRow({ id: action.id }) as Element)
      let hints = elements.filter(element => element.type === Hint)
      expect(hints).toHaveLength(2)
      for (const hint of hints) {
        expect(hint.props.delayDuration).toBe(50)
        expect(hint.props.side).toBe('top')
        expect(hint.props.disabled).toBe(false)
      }
      const description = descendants(hints[0].props.label).find(element => element.props.className === 'tooltip-description')!
      expect(description.props.children).toBe(action.description)
      expect(hints[0].props.children.props.tabIndex).toBe(0)
      expect(hints[0].props.children.props.className).toBe('shortcut-action-name')
      expect(hints[1].props.label).toContain('点击后按下新的快捷键')
      expect(hints[1].props.label).toContain('Esc 取消')
      expect(elements.filter(element => element.type === 'p')).toHaveLength(0)
      const panel = render(action.id)
      expect(panel.reset.hintSide).toBe('top')
      expect(panel.reset.hintDelayDuration).toBe(50)
      panel.recorder.onClick()
      test.cursor = 0
      elements = descendants(ShortcutSettingRow({ id: action.id }) as Element)
      hints = elements.filter(element => element.type === Hint)
      expect(hints.every(hint => hint.props.disabled)).toBe(true)
    }
  })
})
