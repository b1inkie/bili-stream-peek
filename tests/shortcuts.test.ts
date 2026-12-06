import { afterEach, describe, expect, it } from 'vitest'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { captureShortcut, defaultShortcuts, eventShortcut, isShortcutControlTarget, isShortcutEditingTarget, resolveShortcutSettings, sameShortcut, shortcutAction, shortcutBindingSchema, shortcutConflict, shortcutLabel, type ShortcutKeyEvent } from '../src/shared/shortcuts'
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
    expect(shortcutLabel(defaultShortcuts().togglePlayback)).toBe('Space')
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
    const settings = { ...defaultShortcuts(), toggleSidebar: custom }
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
    expect(resolveShortcutSettings({ toggleSidebar: custom })).toEqual({ ...defaultShortcuts(), toggleSidebar: custom })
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
    expect(useBoard.getState().shortcuts).toEqual({ ...defaultShortcuts(), toggleSidebar: custom })
    for (const key of ['rooms', 'paused', 'playback', 'liveStatuses'] as const) expect(useBoard.getState()[key]).toBe(before[key])
    expect(() => useBoard.getState().setShortcut('toggleSidebar', { ...custom, code: 'KeyK', shift: false })).toThrow()
    expect(useBoard.getState().shortcuts).toEqual({ ...defaultShortcuts(), toggleSidebar: custom })
    useBoard.getState().setShortcut('toggleSidebar', defaultShortcuts().toggleSidebar)
    expect(useBoard.getState().shortcuts).toEqual(defaultShortcuts())
    expect(useBoard.getState().paused).toBe(before.paused)
  })
  it('默认Space只触发激活卡片播放暂停，输入、菜单、重复按键及焦点控件不误触发', () => {
    const space = event({ code: 'Space', ctrlKey: false })
    expect(shortcutAction(space, defaultShortcuts(), { editable: false, modalOpen: false })).toBe('togglePlayback')
    expect(shortcutAction({ ...space, ctrlKey: true }, defaultShortcuts(), { editable: false, modalOpen: false })).toBeUndefined()
    expect(shortcutAction({ ...space, shiftKey: true }, defaultShortcuts(), { editable: false, modalOpen: false })).toBeUndefined()
    expect(shortcutAction(space, defaultShortcuts(), { editable: true, modalOpen: false })).toBeUndefined()
    expect(shortcutAction(space, defaultShortcuts(), { editable: false, modalOpen: true })).toBeUndefined()
    expect(shortcutAction(space, defaultShortcuts(), { editable: false, modalOpen: false, interactive: true })).toBeUndefined()
    for (const patch of [{ repeat: true }, { isComposing: true }, { keyCode: 229 }, { defaultPrevented: true }, { getModifierState: () => true }]) {
      expect(shortcutAction({ ...space, ...patch }, defaultShortcuts(), { editable: false, modalOpen: false })).toBeUndefined()
    }
    expect(captureShortcut(space)).toEqual({ type: 'binding', binding: defaultShortcuts().togglePlayback })
    expect(isShortcutControlTarget({ closest: () => ({}) })).toBe(true)
    expect(isShortcutControlTarget({ closest: () => null })).toBe(false)
    expect(isShortcutControlTarget(null)).toBe(false)
    const settings = { ...defaultShortcuts(), togglePlayback: custom }
    expect(shortcutAction(space, settings, { editable: false, modalOpen: false })).toBeUndefined()
    expect(shortcutAction(event({ code: 'KeyJ', shiftKey: true }), settings, { editable: false, modalOpen: false })).toBe('togglePlayback')
  })
  it('新动作兼容旧配置、跨动作冲突被拒绝，更新/恢复一项不改另一项', () => {
    const defaults = defaultShortcuts()
    expect(resolveShortcutSettings({ toggleSidebar: custom })).toEqual({ toggleSidebar: custom, togglePlayback: defaults.togglePlayback })
    expect(resolveShortcutSettings({ toggleSidebar: custom, togglePlayback: { code: 'bad' } })).toEqual({ toggleSidebar: custom, togglePlayback: defaults.togglePlayback })
    expect(resolveShortcutSettings({ toggleSidebar: custom, togglePlayback: custom })).toEqual(defaults)
    expect(shortcutConflict('togglePlayback', defaults.toggleSidebar, defaults)).toContain('展开/收起')
    expect(shortcutConflict('toggleSidebar', defaults.togglePlayback, defaults)).toContain('激活卡片')
    useBoard.setState({ shortcuts: defaults })
    expect(() => useBoard.getState().setShortcut('togglePlayback', defaults.toggleSidebar)).toThrow('冲突')
    useBoard.getState().setShortcut('togglePlayback', custom)
    expect(useBoard.getState().shortcuts.toggleSidebar).toEqual(defaults.toggleSidebar)
    expect(useBoard.getState().shortcuts.togglePlayback).toEqual(custom)
    expect(() => useBoard.getState().setShortcut('toggleSidebar', custom)).toThrow('冲突')
    useBoard.getState().setShortcut('togglePlayback', defaults.togglePlayback)
    expect(useBoard.getState().shortcuts).toEqual(defaults)
  })
  it('只有明确激活且仍存在的房间可切换；其他房间、几何和媒体状态不变', () => {
    const rooms = [newTile('6', 0, 1000), newTile('7', 1, 1000)]
    useBoard.setState({ rooms, paused: { '6': true, '7': false }, playback: { '6': { phase: 'paused' }, '7': { phase: 'playing' } }, loaded: true })
    const before = useBoard.getState()
    useBoard.getState().togglePlayback('')
    useBoard.getState().togglePlayback('deleted')
    expect(useBoard.getState()).toBe(before)
    useBoard.getState().togglePlayback('6')
    expect(useBoard.getState().paused).toEqual({ '6': false, '7': false })
    useBoard.getState().togglePlayback('6')
    expect(useBoard.getState().paused).toEqual({ '6': true, '7': false })
    expect(useBoard.getState().rooms).toBe(before.rooms)
    expect(useBoard.getState().playback).toBe(before.playback)
    useBoard.setState({ loaded: false })
    const unloaded = useBoard.getState()
    useBoard.getState().togglePlayback('6')
    expect(useBoard.getState()).toBe(unloaded)
  })
  it('文件保存、重开及恢复默认后键位和暂停记录均保留', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'peek-shortcuts-'))
    try {
      const file = join(directory, 'workspace.json'), store = new WorkspaceStore(file)
      const workspace = { version: 1 as const, rooms: [newTile('6', 0, 1000)], paused: { '6': true }, shortcuts: { toggleSidebar: custom, togglePlayback: defaultShortcuts().togglePlayback } }
      await store.save(workspace)
      const restored = await new WorkspaceStore(file).load()
      expect(restored.shortcuts).toEqual({ toggleSidebar: custom, togglePlayback: defaultShortcuts().togglePlayback })
      expect(restored.paused).toEqual({ '6': true })
      await store.save({ ...restored, shortcuts: defaultShortcuts() })
      expect((await new WorkspaceStore(file).load()).shortcuts).toEqual(defaultShortcuts())
    } finally { await rm(directory, { recursive: true }) }
  })
})
