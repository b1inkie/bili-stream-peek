import { afterEach, describe, expect, it } from 'vitest'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { captureShortcut, defaultShortcuts, eventShortcut, isShortcutEditingTarget, resolveShortcutSettings, sameShortcut, shortcutAction, shortcutBindingSchema, shortcutLabel, type ShortcutKeyEvent } from '../src/shared/shortcuts'
import { workspaceSchema } from '../src/shared/contracts'
import { newTile } from '../src/shared/layout'
import { WorkspaceStore } from '../src/main/storage'
import { useBoard } from '../src/renderer/src/store'

const event = (patch: Partial<ShortcutKeyEvent> = {}): ShortcutKeyEvent => ({ code: 'KeyB', ctrlKey: true, altKey: false, shiftKey: false, metaKey: false, ...patch })
const custom = { code: 'KeyJ', ctrl: true, alt: false, shift: true, meta: false }
afterEach(() => useBoard.setState({ shortcuts: defaultShortcuts(), rooms: [], paused: {}, playback: {}, liveStatuses: {}, checkingStatus: {}, loaded: false }))

describe('快捷键配置与触发边界', () => {
  it('默认Ctrl+B，支持自定义规范显示，恢复默认不复用可变对象', () => {
    expect(shortcutLabel(defaultShortcuts().toggleSidebar)).toBe('Ctrl+B')
    expect(shortcutLabel(custom)).toBe('Ctrl+Shift+J')
    expect(shortcutLabel({ ...custom, code: 'Digit1', ctrl: false, alt: true, shift: false })).toBe('Alt+1')
    expect(shortcutLabel({ ...custom, code: 'ArrowUp', shift: false })).toBe('Ctrl+↑')
    expect(shortcutLabel({ ...custom, code: 'F8', ctrl: false, shift: false })).toBe('F8')
    expect(sameShortcut(defaultShortcuts().toggleSidebar, defaultShortcuts().toggleSidebar)).toBe(true)
    expect(sameShortcut(custom, defaultShortcuts().toggleSidebar)).toBe(false)
    const changed = defaultShortcuts(); changed.toggleSidebar.code = 'KeyJ'
    expect(defaultShortcuts().toggleSidebar.code).toBe('KeyB')
  })
  it('只精确匹配修饰键，改键后旧Ctrl+B不再生效', () => {
    expect(shortcutAction(event(), defaultShortcuts(), { editable: false, modalOpen: false })).toBe('toggleSidebar')
    expect(shortcutAction(event({ shiftKey: true }), defaultShortcuts(), { editable: false, modalOpen: false })).toBeUndefined()
    expect(shortcutAction(event({ ctrlKey: false, metaKey: true }), defaultShortcuts(), { editable: false, modalOpen: false })).toBeUndefined()
    const settings = { toggleSidebar: custom }
    expect(shortcutAction(event(), settings, { editable: false, modalOpen: false })).toBeUndefined()
    expect(shortcutAction(event({ code: 'KeyJ', shiftKey: true }), settings, { editable: false, modalOpen: false })).toBe('toggleSidebar')
    expect(shortcutAction(event({ code: 'KeyK' }), settings, { editable: false, modalOpen: false })).toBe('addRoom')
    expect(shortcutAction(event({ code: 'KeyK', ctrlKey: false, metaKey: true }), settings, { editable: false, modalOpen: false })).toBe('addRoom')
  })
  it('输入、弹窗、重复、输入法及已消费事件都不执行任何操作', () => {
    expect(shortcutAction(event(), defaultShortcuts(), { editable: true, modalOpen: false })).toBeUndefined()
    expect(shortcutAction(event(), defaultShortcuts(), { editable: false, modalOpen: true })).toBeUndefined()
    for (const patch of [{ repeat: true }, { isComposing: true }, { keyCode: 229 }, { defaultPrevented: true }, { getModifierState: () => true }]) {
      expect(shortcutAction(event(patch), defaultShortcuts(), { editable: false, modalOpen: false })).toBeUndefined()
    }
    expect(isShortcutEditingTarget(null)).toBe(false)
    expect(isShortcutEditingTarget({ isContentEditable: true })).toBe(true)
    expect(isShortcutEditingTarget({ closest: (selector: string) => selector.includes('input') ? {} : null })).toBe(true)
    expect(isShortcutEditingTarget({ closest: () => null })).toBe(false)
  })
  it('录入支持取消/Tab、纯修饰键和冲突提示，不接受普通单键', () => {
    expect(captureShortcut(event())).toEqual({ type: 'binding', binding: defaultShortcuts().toggleSidebar })
    expect(eventShortcut(event({ code: 'KeyJ', shiftKey: true }))).toEqual(custom)
    expect(captureShortcut(event({ code: 'Escape' }))).toEqual({ type: 'cancel' })
    expect(captureShortcut(event({ code: 'Tab' }))).toEqual({ type: 'skip' })
    expect(captureShortcut(event({ code: 'ControlLeft' }))).toEqual({ type: 'modifier' })
    expect(captureShortcut(event({ repeat: true }))).toEqual({ type: 'modifier' })
    expect(captureShortcut(event({ ctrlKey: false })).type).toBe('invalid')
    expect(captureShortcut(event({ code: 'KeyK' }))).toMatchObject({ type: 'invalid', message: expect.stringContaining('添加直播间') })
    for (const patch of [{ code: 'F5' }, { code: 'F12' }, { code: 'KeyR' }, { code: 'KeyW' }, { code: 'F4', altKey: true }, { code: 'Delete', altKey: true }, { code: 'F13' }, { code: 'Numpad1' }, { isComposing: true }, { keyCode: 229 }, { getModifierState: () => true }]) expect(captureShortcut(event(patch)).type).toBe('invalid')
    expect(captureShortcut(event({ code: 'F8', ctrlKey: false }))).toMatchObject({ type: 'binding' })
  })
  it('旧布局和坏配置恢复默认，不阻止正常房间/暂停布局读取', () => {
    for (const value of [undefined, null, {}, { toggleSidebar: { code: 'bad' } }, { toggleSidebar: { ...custom, code: 'KeyK', shift: false } }]) expect(resolveShortcutSettings(value)).toEqual(defaultShortcuts())
    expect(resolveShortcutSettings({ toggleSidebar: custom })).toEqual({ toggleSidebar: custom })
    expect(shortcutBindingSchema.safeParse({ ...custom, ctrl: 'true' }).success).toBe(false)
    const saved = workspaceSchema.parse({ version: 1, rooms: [newTile('6', 0, 1000)], paused: { '6': true }, shortcuts: { toggleSidebar: { code: 'invalid' } } })
    expect(saved.paused).toEqual({ '6': true })
    expect(resolveShortcutSettings(saved.shortcuts)).toEqual(defaultShortcuts())
  })
  it('更新/恢复仅更新快捷键，不改变房间引用、媒体和暂停意图', () => {
    const room = newTile('6', 0, 1000)
    useBoard.setState({ rooms: [room], paused: { '6': true }, playback: { '6': { phase: 'paused' } }, loaded: true, shortcuts: defaultShortcuts() })
    const before = useBoard.getState()
    useBoard.getState().setShortcut('toggleSidebar', custom)
    expect(useBoard.getState().shortcuts).toEqual({ toggleSidebar: custom })
    for (const key of ['rooms', 'paused', 'playback', 'liveStatuses'] as const) expect(useBoard.getState()[key]).toBe(before[key])
    expect(() => useBoard.getState().setShortcut('toggleSidebar', { ...custom, code: 'KeyK', shift: false })).toThrow()
    expect(useBoard.getState().shortcuts).toEqual({ toggleSidebar: custom })
    useBoard.getState().setShortcut('toggleSidebar', defaultShortcuts().toggleSidebar)
    expect(useBoard.getState().shortcuts).toEqual(defaultShortcuts())
    expect(useBoard.getState().paused).toBe(before.paused)
  })
  it('文件保存、重开及恢复默认后键位和暂停记录均保留', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'peek-shortcuts-'))
    try {
      const file = join(directory, 'workspace.json'), store = new WorkspaceStore(file)
      const workspace = { version: 1 as const, rooms: [newTile('6', 0, 1000)], paused: { '6': true }, shortcuts: { toggleSidebar: custom } }
      await store.save(workspace)
      const restored = await new WorkspaceStore(file).load()
      expect(restored.shortcuts).toEqual({ toggleSidebar: custom })
      expect(restored.paused).toEqual({ '6': true })
      await store.save({ ...restored, shortcuts: defaultShortcuts() })
      expect((await new WorkspaceStore(file).load()).shortcuts).toEqual(defaultShortcuts())
    } finally { await rm(directory, { recursive: true }) }
  })
})
