import { isShortcutEditingTarget, sameShortcut, eventShortcut, shortcutAction, type ShortcutKeyEvent, type ShortcutSettings } from '../../shared/shortcuts'

export interface PlaybackInputState { mode: 'pointer' | 'keyboard'; spaceClaimed: boolean }
type SpaceEvent = ShortcutKeyEvent & { target: EventTarget | null; preventDefault(): void; stopPropagation(): void }
const BUTTONS = 'button,a[href],[role="button"],[role="switch"]'
const NATIVE_SCOPES = '[role="dialog"],[role="menu"],[role="listbox"],[role="option"],[role="menuitem"],[role="menuitemradio"],[role="menuitemcheckbox"],[role="slider"],[data-shortcut-native]'
function closest(target: EventTarget | null, selector: string): unknown {
  return (target as { closest?: (value: string) => unknown } | null)?.closest?.(selector)
}

/** 捕获阶段只接管鼠标遗留按钮焦点上的播放Space；不blur、不伪造点击，键盘导航保持原生语义。 */
export function playbackSpaceEvents(state: PlaybackInputState, settings: ShortcutSettings, modalOpen: () => boolean, togglePlayback: () => void) {
  const consume = (event: SpaceEvent) => { event.preventDefault(); event.stopPropagation() }
  return {
    pointerdown: () => { state.mode = 'pointer' },
    keydown: (event: SpaceEvent) => {
      if (event.code === 'Space' && state.spaceClaimed) { consume(event); return }
      const pointerButton = state.mode === 'pointer' && !!closest(event.target, BUTTONS)
      const playbackSpace = event.code === 'Space' && sameShortcut(eventShortcut(event), settings.togglePlayback)
      if (pointerButton && playbackSpace && !modalOpen() && !isShortcutEditingTarget(event.target) && !closest(event.target, NATIVE_SCOPES) && !event.defaultPrevented && !event.isComposing && event.keyCode !== 229 && !event.getModifierState?.('AltGraph')) {
        const action = shortcutAction(event, settings, { editable: false, modalOpen: false })
        state.spaceClaimed = true
        consume(event) // 长按也阻止原生按钮激活，但只在首次keydown切换播放。
        if (action === 'togglePlayback') togglePlayback()
        return
      }
      if (!/^(Control|Alt|Shift|Meta)(Left|Right)$/.test(event.code)) state.mode = 'keyboard'
    },
    keyup: (event: SpaceEvent) => {
      if (event.code !== 'Space' || !state.spaceClaimed) return
      consume(event); state.spaceClaimed = false // 阻止keyup合成按钮click，目标在暂停后重新渲染也不例外。
    },
    blur: () => { state.mode = 'keyboard'; state.spaceClaimed = false }
  }
}
