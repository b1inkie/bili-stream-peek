import { z } from 'zod'

const namedKeys: Record<string, string> = {
  Space: 'Space', Enter: 'Enter', Backspace: 'Backspace', Delete: 'Delete',
  Insert: 'Insert', Home: 'Home', End: 'End', PageUp: 'PageUp', PageDown: 'PageDown',
  ArrowUp: '↑', ArrowDown: '↓', ArrowLeft: '←', ArrowRight: '→',
  Minus: '-', Equal: '=', BracketLeft: '[', BracketRight: ']', Backslash: '\\',
  Semicolon: ';', Quote: "'", Comma: ',', Period: '.', Slash: '/', Backquote: '`'
}
function supportedCode(code: string): boolean {
  return /^(Key[A-Z]|Digit[0-9]|F([1-9]|1[0-2]))$/.test(code) || Object.hasOwn(namedKeys, code)
}
export interface ShortcutBinding { code: string; ctrl: boolean; alt: boolean; shift: boolean; meta: boolean }
export interface ShortcutSettings { toggleSidebar: ShortcutBinding; togglePlayback: ShortcutBinding }
export type ShortcutId = keyof ShortcutSettings
export const SHORTCUT_LABEL = '展开/收起直播间列表'
export const shortcutActions: { id: ShortcutId; label: string; description: string }[] = [
  { id: 'toggleSidebar', label: SHORTCUT_LABEL, description: '展开或收起左侧直播间列表，腾出画布空间；不会改变直播的播放状态。' },
  { id: 'togglePlayback', label: '播放/暂停激活卡片', description: '播放或暂停当前激活的直播卡片；点击卡片或左侧条目可激活，没有激活卡片时不操作其他直播。' }
]
export function defaultShortcuts(): ShortcutSettings {
  return {
    toggleSidebar: { code: 'KeyB', ctrl: true, alt: false, shift: false, meta: false },
    togglePlayback: { code: 'Space', ctrl: false, alt: false, shift: false, meta: false }
  }
}
export function sameShortcut(a: ShortcutBinding, b: ShortcutBinding): boolean {
  return a.code === b.code && a.ctrl === b.ctrl && a.alt === b.alt && a.shift === b.shift && a.meta === b.meta
}
export function shortcutLabel(binding: ShortcutBinding): string {
  const key = /^Key[A-Z]$/.test(binding.code) ? binding.code.slice(3) : /^Digit[0-9]$/.test(binding.code) ? binding.code.slice(5) : namedKeys[binding.code] || binding.code
  return [...(binding.ctrl ? ['Ctrl'] : []), ...(binding.alt ? ['Alt'] : []), ...(binding.shift ? ['Shift'] : []), ...(binding.meta ? ['Meta'] : []), key].join('+')
}
export function shortcutProblem(binding: ShortcutBinding): string | undefined {
  if (!supportedCode(binding.code)) return '暂不支持这个按键'
  if (!binding.ctrl && !binding.alt && !binding.meta && !/^F\d+$/.test(binding.code) && !(binding.code === 'Space' && !binding.shift)) return '请使用 Ctrl、Alt 或 Meta 加其他按键，或使用 Space'
  if (binding.code === 'KeyK' && (binding.ctrl || binding.meta) && !binding.alt && !binding.shift) return '与“添加直播间”的快捷键冲突'
  if (['F5', 'F12'].includes(binding.code) || (binding.alt && binding.code === 'F4') ||
      ((binding.ctrl || binding.meta) && !binding.alt && ['KeyR', 'KeyW', 'KeyQ', 'KeyN', 'KeyT', 'KeyL'].includes(binding.code)) ||
      (binding.ctrl && binding.alt && ['Delete', 'KeyI', 'KeyJ'].includes(binding.code))) return '这个组合由系统或窗口保留，请换一个'
  return undefined
}
export const shortcutBindingSchema = z.object({
  code: z.string().max(24), ctrl: z.boolean(), alt: z.boolean(), shift: z.boolean(), meta: z.boolean()
}).refine(binding => !shortcutProblem(binding), '快捷键无效或与已有操作冲突')
// 损坏的快捷键配置不能导致房间布局无法恢复。
export const shortcutSettingsSchema = z.object({
  toggleSidebar: shortcutBindingSchema.optional().catch(undefined),
  togglePlayback: shortcutBindingSchema.optional().catch(undefined)
}).catch({})
export function resolveShortcutSettings(value: unknown): ShortcutSettings {
  const saved = shortcutSettingsSchema.parse(value)
  const defaults = defaultShortcuts()
  const settings = { toggleSidebar: saved.toggleSidebar || defaults.toggleSidebar, togglePlayback: saved.togglePlayback || defaults.togglePlayback }
  return sameShortcut(settings.toggleSidebar, settings.togglePlayback) ? defaults : settings
}

export function shortcutConflict(id: ShortcutId, binding: ShortcutBinding, settings: ShortcutSettings): string | undefined {
  const problem = shortcutProblem(binding)
  if (problem) return problem
  const other = shortcutActions.find(action => action.id !== id && sameShortcut(binding, settings[action.id]))
  return other ? `与“${other.label}”的快捷键冲突` : undefined
}

export interface ShortcutKeyEvent {
  code: string; ctrlKey: boolean; altKey: boolean; shiftKey: boolean; metaKey: boolean
  repeat?: boolean; isComposing?: boolean; defaultPrevented?: boolean; keyCode?: number
  getModifierState?: (key: string) => boolean
}
export function eventShortcut(event: ShortcutKeyEvent): ShortcutBinding {
  return { code: event.code, ctrl: event.ctrlKey, alt: event.altKey, shift: event.shiftKey, meta: event.metaKey }
}
export type ShortcutCapture = { type: 'cancel' | 'skip' | 'modifier' } | { type: 'invalid'; message: string } | { type: 'binding'; binding: ShortcutBinding }
export function captureShortcut(event: ShortcutKeyEvent): ShortcutCapture {
  if (event.isComposing || event.keyCode === 229 || event.getModifierState?.('AltGraph')) return { type: 'invalid', message: '请结束输入法组合后再设置' }
  if (event.code === 'Escape') return { type: 'cancel' }
  if (event.code === 'Tab') return { type: 'skip' }
  if (/^(Control|Alt|Shift|Meta)(Left|Right)$/.test(event.code) || event.repeat) return { type: 'modifier' }
  const binding = eventShortcut(event)
  const message = shortcutProblem(binding)
  return message ? { type: 'invalid', message } : { type: 'binding', binding }
}
export function isShortcutEditingTarget(target: unknown): boolean {
  const element = target as { isContentEditable?: boolean; closest?: (selector: string) => unknown } | null
  return !!(element?.isContentEditable || element?.closest?.('input,textarea,select,[role="textbox"],[role="combobox"],[data-shortcut-recorder]'))
}
export function isShortcutControlTarget(target: unknown): boolean {
  const element = target as { closest?: (selector: string) => unknown } | null
  return !!element?.closest?.('button,a[href],input,textarea,select,[role="button"],[role="switch"],[role="slider"],[role="option"],[role="menuitem"],[role="listbox"]')
}
export function shortcutAction(event: ShortcutKeyEvent, settings: ShortcutSettings, context: { editable: boolean; modalOpen: boolean; interactive?: boolean }): ShortcutId | 'addRoom' | undefined {
  if (event.defaultPrevented || event.repeat || event.isComposing || event.keyCode === 229 || event.getModifierState?.('AltGraph') || context.editable || context.modalOpen) return undefined
  // Space/Enter 保留焦点控件的原生激活语义，不能同时触发按钮点击和卡片快捷键。
  if (context.interactive && ['Space', 'Enter'].includes(event.code) && !event.ctrlKey && !event.altKey && !event.metaKey) return undefined
  if (sameShortcut(eventShortcut(event), settings.toggleSidebar)) return 'toggleSidebar'
  if (sameShortcut(eventShortcut(event), settings.togglePlayback)) return 'togglePlayback'
  if (event.code === 'KeyK' && (event.ctrlKey || event.metaKey) && !event.altKey && !event.shiftKey) return 'addRoom'
  return undefined
}
