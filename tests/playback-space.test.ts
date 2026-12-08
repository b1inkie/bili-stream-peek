import { describe, expect, it, vi } from 'vitest'
import { defaultShortcuts, type ShortcutKeyEvent } from '../src/shared/shortcuts'
import { playbackSpaceEvents, type PlaybackInputState } from '../src/renderer/src/playback-space'

function target(options: { button?: boolean; editing?: boolean; native?: boolean } = {}) {
  return { closest: (selector: string) => selector.startsWith('button,') ? options.button ? {} : null
    : selector.startsWith('input,') ? options.editing ? {} : null
      : selector.startsWith('[role="dialog"]') ? options.native ? {} : null : null } as unknown as EventTarget
}
function key(element: EventTarget | null, patch: Partial<ShortcutKeyEvent> = {}) {
  const event = { code: 'Space', ctrlKey: false, altKey: false, shiftKey: false, metaKey: false, target: element, defaultPrevented: false, ...patch,
    preventDefault: vi.fn(() => { event.defaultPrevented = true }), stopPropagation: vi.fn() }
  return event
}
function fixture() {
  const state: PlaybackInputState = { mode: 'keyboard', spaceClaimed: false }, toggle = vi.fn(), modal = vi.fn(() => false)
  const handlers = playbackSpaceEvents(state, defaultShortcuts(), modal, toggle)
  return { state, toggle, modal, handlers }
}

describe('鼠标点击后的Space播放路由', () => {
  it('捕获keydown和keyup，阻止焦点按钮原生click；重复按Space一直播放/暂停，不切回按钮激活', () => {
    const f = fixture(), button = target({ button: true }), buttonClick = vi.fn()
    f.handlers.pointerdown()
    for (let index = 0; index < 3; index++) {
      const down = key(button), up = key(button)
      f.handlers.keydown(down)
      f.handlers.keyup(up)
      if (!down.defaultPrevented && !up.defaultPrevented) buttonClick()
      expect(down.preventDefault).toHaveBeenCalledTimes(1)
      expect(up.preventDefault).toHaveBeenCalledTimes(1)
      expect(down.stopPropagation).toHaveBeenCalledTimes(1)
      expect(up.stopPropagation).toHaveBeenCalledTimes(1)
      expect(f.state.mode).toBe('pointer')
      expect(f.state.spaceClaimed).toBe(false)
    }
    expect(f.toggle).toHaveBeenCalledTimes(3)
    expect(buttonClick).not.toHaveBeenCalled()
  })
  it('长按只切换一次，按键期间切换焦点/按钮卸载或打开弹窗，keyup仍阻止默认激活', () => {
    const f = fixture(), button = target({ button: true })
    f.handlers.pointerdown()
    f.handlers.keydown(key(button))
    for (let repeat = 0; repeat < 4; repeat++) {
      const event = key(button, { repeat: true })
      f.handlers.keydown(event)
      expect(event.defaultPrevented).toBe(true)
    }
    f.modal.mockReturnValue(true)
    const up = key(target({ editing: true }))
    f.handlers.keyup(up)
    expect(up.defaultPrevented).toBe(true)
    expect(f.toggle).toHaveBeenCalledTimes(1)
    expect(f.state.spaceClaimed).toBe(false)
    f.modal.mockReturnValue(false)
    f.handlers.pointerdown()
    const repeatOnly = key(button, { repeat: true })
    f.handlers.keydown(repeatOnly)
    expect(repeatOnly.defaultPrevented).toBe(true)
    expect(f.toggle).toHaveBeenCalledTimes(1)
  })
  it('Tab/方向键/Enter明确切回键盘模式，聚焦按钮的Space仍能原生激活；新鼠标操作重新交回播放', () => {
    for (const code of ['Tab', 'ArrowDown', 'Enter', 'Escape']) {
      const f = fixture(), button = target({ button: true })
      f.handlers.pointerdown()
      f.handlers.keydown(key(button, { code }))
      const event = key(button)
      f.handlers.keydown(event); f.handlers.keyup(key(button))
      expect(event.defaultPrevented).toBe(false)
      expect(f.toggle).not.toHaveBeenCalled()
      f.handlers.pointerdown(); f.handlers.keydown(key(button))
      expect(f.toggle).toHaveBeenCalledTimes(1)
    }
  })
  it('输入/滑条/菜单项/列表框及弹窗保留原生Space，普通画面不被捕获并留给原有快捷键', () => {
    for (const element of [target({ editing: true }), target({ button: true, editing: true }), target({ button: true, native: true }), target({ native: true }), target(), null]) {
      const f = fixture(); f.handlers.pointerdown()
      const event = key(element)
      f.handlers.keydown(event)
      expect(event.defaultPrevented).toBe(false)
      expect(f.toggle).not.toHaveBeenCalled()
    }
    const f = fixture(); f.handlers.pointerdown(); f.modal.mockReturnValue(true)
    const event = key(target({ button: true })); f.handlers.keydown(event)
    expect(event.defaultPrevented).toBe(false); expect(f.toggle).not.toHaveBeenCalled()
  })
  it('只匹配已设置的播放Space，不抢其他快捷键、修饰键、输入法或已处理事件', () => {
    for (const patch of [{ code: 'Enter' }, { ctrlKey: true }, { shiftKey: true }, { altKey: true }, { metaKey: true }, { isComposing: true }, { keyCode: 229 }, { defaultPrevented: true }, { getModifierState: () => true }]) {
      const f = fixture(); f.handlers.pointerdown()
      const event = key(target({ button: true }), patch); f.handlers.keydown(event)
      expect(f.toggle).not.toHaveBeenCalled()
      expect(event.preventDefault).not.toHaveBeenCalled()
    }
    const settings = defaultShortcuts(); settings.togglePlayback = { code: 'KeyP', ctrl: true, alt: false, shift: false, meta: false }
    const state: PlaybackInputState = { mode: 'pointer', spaceClaimed: false }, toggle = vi.fn()
    const handler = playbackSpaceEvents(state, settings, () => false, toggle)
    const event = key(target({ button: true })); handler.keydown(event)
    expect(event.defaultPrevented).toBe(false); expect(toggle).not.toHaveBeenCalled()
  })
  it('支持真正DOM事件的非可枚举属性，不展开丢失code/repeat；窗口失焦清掉按住标记', () => {
    const f = fixture(); f.handlers.pointerdown()
    const event = { target: target({ button: true }), preventDefault: vi.fn(), stopPropagation: vi.fn() } as ReturnType<typeof key>
    for (const [name, value] of Object.entries({ code: 'Space', ctrlKey: false, altKey: false, shiftKey: false, metaKey: false, repeat: false })) Object.defineProperty(event, name, { get: () => value })
    f.handlers.keydown(event)
    expect(f.toggle).toHaveBeenCalledTimes(1)
    expect(f.state.spaceClaimed).toBe(true)
    f.handlers.blur()
    expect(f.state).toEqual({ mode: 'keyboard', spaceClaimed: false })
    const up = key(event.target); f.handlers.keyup(up)
    expect(up.preventDefault).not.toHaveBeenCalled()
    f.handlers.pointerdown(); f.handlers.keydown(key(event.target))
    expect(f.toggle).toHaveBeenCalledTimes(2)
  })
})
