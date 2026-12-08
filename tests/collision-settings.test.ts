import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { ReactElement } from 'react'
import { newTile } from '../src/shared/layout'
import { defaultShortcuts } from '../src/shared/shortcuts'
import { normalizeLayout, validLayout } from '../src/shared/collision-layout'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
const test = vi.hoisted(() => ({ board: null as any, effects: [] as { callback: () => void | (() => void); deps?: unknown[] }[] }))
vi.mock('react', async original => ({ ...await original<typeof import('react')>(),
  useState: (initial: unknown) => [initial === false ? true : initial, vi.fn()],
  useRef: (current: unknown) => ({ current }),
  useEffect: (callback: () => void | (() => void), deps?: unknown[]) => test.effects.push({ callback, deps })
}))
vi.mock('../src/renderer/src/store', () => ({ useBoard: Object.assign((selector: (state: any) => unknown) => selector(test.board), { getState: () => test.board, setState: (patch: any) => Object.assign(test.board, patch) }) }))
vi.mock('../src/renderer/src/LiveTile', () => ({ LiveTile: () => null }))
import { App } from '../src/renderer/src/App'
import { Hint, Modal, ThemedSelect, ToggleSwitch } from '../src/renderer/src/ui'
import { LiveTile } from '../src/renderer/src/LiveTile'

type Element = ReactElement<any>
const nodes = (element: Element): Element[] => [element, ...[element.props.children].flat(Infinity).filter(child => child && typeof child === 'object').flatMap(nodes)]
const save = vi.fn(), load = vi.fn()
beforeEach(() => {
  test.effects = []; save.mockReset().mockResolvedValue({ ok: true, data: null }); load.mockReset()
  const rooms = [newTile('6', 0, 1000), { ...newTile('7', 1, 1000), x: 24 }]
  test.board = { rooms, paused: { '6': true, '7': true }, liveStatuses: {}, checkingStatus: {}, controlsOnFocus: true, shortcuts: defaultShortcuts(), loaded: true, avoidOverlap: false, arrangementGap: 8, danmakuStyle: 'comments', setDanmakuStyle: vi.fn(), defaultQuality: 'preview', setDefaultQuality: vi.fn(), sidebarOpen: true, setSidebarOpen: vi.fn(), geometryGesture: null, geometryPreview: null, viewport: { width: 1000, height: 650 }, setAvoidOverlap: vi.fn() }
  vi.stubGlobal('window', { peek: { saveWorkspace: save, loadWorkspace: load } })
  vi.stubGlobal('sessionStorage', { getItem: () => null })
})
afterEach(() => vi.unstubAllGlobals())
function render() { test.effects = []; return nodes(App() as Element) }

describe('避免重叠设置集成', () => {
  it('新开关默认关闭，50ms上方提示说明行为，切换调用布局动作而非播放', () => {
    const elements = render()
    const toggle = elements.find(element => element.type === ToggleSwitch && element.props.label === '卡片避免重叠')!
    const hint = elements.find(element => element.type === Hint && nodes(element).includes(toggle))!
    expect(toggle.props.checked).toBe(false)
    expect(hint.props.side).toBe('top'); expect(hint.props.delayDuration).toBe(50)
    const warning = nodes(hint.props.label).find(element => element.props.className === 'tooltip-warning')!
    expect(warning.props.children).toBe('实验性功能，可能效果不佳。')
    expect(nodes(hint.props.label).find(element => element.type === 'span')!.props.children).toContain('达到最小尺寸则限制操作')
    toggle.props.onCheckedChange(true)
    expect(test.board.setAvoidOverlap).toHaveBeenCalledWith(true)
    expect(save).not.toHaveBeenCalled()
  })
  it('四项设置共用等高行和固定行距，不再叠加form-row或开关额外留白；下拉等宽、开关右对齐', () => {
    const css = readFileSync(resolve('src/renderer/src/styles.css'), 'utf8')
    const modal = /^\.settings-modal \{[^}]+\}/m.exec(css)![0]
    expect(modal).toContain('--settings-row-height: 44px')
    expect(modal).toContain('--settings-row-gap: 12px')
    expect(modal).toContain('--settings-control-width: 176px')
    const list = /^\.settings-list \{[^}]+\}/m.exec(css)![0]
    expect(list).toContain('display: grid'); expect(list).toContain('row-gap: var(--settings-row-gap)')
    const row = /^\.settings-row \{[^}]+\}/m.exec(css)![0]
    for (const rule of ['align-items: center', 'min-height: var(--settings-row-height)', 'margin: 0', 'padding: 4px 0', 'minmax(0, 1fr) var(--settings-control-width)']) expect(row).toContain(rule)
    expect(row).not.toContain('border-top')
    expect(css).not.toMatch(/^\.settings-(?:preference|toggle) \{/m)
    expect(css).toMatch(/\.settings-row > \.select-trigger \{[^}]*width: 100%;[^}]*height: 36px;/)
    expect(css).toMatch(/\.settings-row > \.toggle-switch \{[^}]*justify-self: end;/)
    expect(css).toMatch(/\.settings-modal \.modal-heading \{[^}]*margin-bottom: 20px;/)
    expect(css).toMatch(/\.tooltip-warning \{[^}]*color: #f1c580;/)
    const elements = render()
    const settings = elements.find(element => element.type === Modal && element.props.title === '设置')!
    expect(settings.props.className).toBe('settings-modal')
    expect(settings.props.restoreFocusSelector).toBe('[data-settings-trigger]')
    const content = settings.props.children
    expect(content.props.className).toBe('settings-list')
    expect(content.props.children).toHaveLength(4)
    const rows = content.props.children.map((hint: Element) => hint.props.children)
    expect(rows.map((row: Element) => row.props.children[0].props.children)).toEqual(['新窗口选流策略', '弹幕样式', '卡片控件在聚焦时显示', '卡片避免重叠'])
    for (const row of rows) {
      expect(row.props.className.split(' ')).toContain('settings-row')
      expect(row.props.className).not.toContain('form-row')
      expect(row.props.style).toBeUndefined()
    }
    expect(rows.map((row: Element) => row.props.children[1].type)).toEqual([ThemedSelect, ThemedSelect, ToggleSwitch, ToggleSwitch])
    expect(elements.filter(element => element.props.className === 'tooltip-warning')).toHaveLength(0)
  })
  it('保存包含开关但不保存临时预览，预览仅改变渲染几何，不覆盖操作中更新的字段', async () => {
    test.board.avoidOverlap = true
    test.board.geometryPreview = normalizeLayout(test.board.rooms, test.board.viewport).rooms
    test.board.rooms[0] = { ...test.board.rooms[0], anchor: '最新主播', quality: 150 }
    const elements = render()
    const cards = elements.filter(element => element.type === LiveTile)
    expect(cards[0].props.room).toMatchObject({ anchor: '最新主播', quality: 150 })
    expect(cards[1].props.room.x).toBe(test.board.geometryPreview[1].x)
    const saving = test.effects.find(effect => effect.callback.toString().includes('saveWorkspace'))!
    saving.callback()
    await Promise.resolve()
    expect(save).toHaveBeenCalledWith({ version: 1, rooms: test.board.rooms, paused: test.board.paused, controlsOnFocus: true, shortcuts: test.board.shortcuts, avoidOverlap: true, arrangementGap: 8, danmakuStyle: 'comments', defaultQuality: 'preview', sidebarOpen: true })
    expect(save.mock.calls[0][0].rooms).not.toBe(test.board.geometryPreview)
  })
  it('启动时忽略磁盘及sessionStorage中的播放记录，保留房间、声音、弹幕和设置，只把所有房间改为暂停', async () => {
    test.board.loaded = false
    const rooms = [{ ...test.board.rooms[0], muted: false, volume: 0.8, danmakuEnabled: true, commentPreferences: { pinned: true, hideAfter: 30, opacity: 60, fontSize: 16 } }, { ...test.board.rooms[1], cardClosed: true }]
    const stored = { version: 1, rooms, paused: { '6': false, '7': false }, danmakuStyle: 'comments', controlsOnFocus: false, defaultQuality: 'high', sidebarOpen: false }
    load.mockResolvedValueOnce({ ok: true, data: stored })
    const getItem = vi.fn(() => JSON.stringify({ '6': false, '7': false, '99': false }))
    vi.stubGlobal('sessionStorage', { getItem })
    render(); test.effects.find(effect => effect.callback.toString().includes('loadWorkspace'))!.callback()
    await Promise.resolve(); await Promise.resolve()
    expect(test.board.paused).toEqual({ '6': true, '7': true })
    expect(test.board.rooms).toBe(rooms)
    expect(test.board).toMatchObject({ loaded: true, danmakuStyle: 'comments', controlsOnFocus: false, defaultQuality: 'high', sidebarOpen: false })
    expect(stored.paused).toEqual({ '6': false, '7': false })
    expect(getItem).not.toHaveBeenCalled()
    render(); test.effects.find(effect => effect.callback.toString().includes('saveWorkspace'))!.callback()
    await Promise.resolve()
    expect(save.mock.calls.at(-1)![0]).toMatchObject({ rooms, paused: { '6': true, '7': true } })
  })
  it('运行中的热更新不重新读磁盘、不暂停正在播放的房间，也不唤醒已暂停的房间', () => {
    test.board.loaded = true
    test.board.paused = { '6': false, '7': true }
    const before = { rooms: test.board.rooms, paused: test.board.paused }
    render(); test.effects.find(effect => effect.callback.toString().includes('loadWorkspace'))!.callback()
    expect(load).not.toHaveBeenCalled()
    expect(test.board.rooms).toBe(before.rooms)
    expect(test.board.paused).toBe(before.paused)
    expect(test.board.paused).toEqual({ '6': false, '7': true })
  })
  it('重开恢复开关并先修复重叠，暂停映射保持，不因新设置主动取流', async () => {
    test.board.loaded = false
    load.mockResolvedValue({ ok: true, data: { version: 1, rooms: test.board.rooms, paused: { '6': true, '7': true }, avoidOverlap: true } })
    render()
    const loading = test.effects.find(effect => effect.callback.toString().includes('loadWorkspace'))!
    loading.callback()
    await Promise.resolve(); await Promise.resolve()
    expect(test.board.avoidOverlap).toBe(true)
    expect(test.board.paused).toEqual({ '6': true, '7': true })
    expect(validLayout(test.board.rooms, normalizeLayout(test.board.rooms, test.board.viewport).bounds)).toBe(true)
    expect(load).toHaveBeenCalledTimes(1)
    expect(save).not.toHaveBeenCalled()
  })
  it('保存并恢复无缝间距为0，不被旧的8px防重叠规则重新撑开', async () => {
    const seamless = [{ ...newTile('6', 0, 1000), x: 24, y: 24 }, { ...newTile('7', 1, 1000), x: 424, y: 24 }]
    test.board.loaded = false
    load.mockResolvedValue({ ok: true, data: { version: 1, rooms: seamless, paused: { '6': true, '7': true }, avoidOverlap: true, arrangementGap: 0 } })
    render()
    test.effects.find(effect => effect.callback.toString().includes('loadWorkspace'))!.callback()
    await Promise.resolve(); await Promise.resolve()
    expect(test.board.arrangementGap).toBe(0)
    expect(test.board.rooms).toBe(seamless)
    expect(test.board.paused).toEqual({ '6': true, '7': true })
    render()
    test.effects.find(effect => effect.callback.toString().includes('saveWorkspace'))!.callback()
    await Promise.resolve()
    expect(save.mock.calls.at(-1)![0].arrangementGap).toBe(0)
  })
  it('恢复布局只挂载未收起的卡片，防重叠整理不移动收起卡片，播放意图强制暂停', async () => {
    test.board.loaded = false
    const closed = { ...test.board.rooms[0], cardClosed: true }
    const rooms = [closed, { ...test.board.rooms[1], x: closed.x, y: closed.y }]
    load.mockResolvedValue({ ok: true, data: { version: 1, rooms, paused: { '6': false, '7': true }, avoidOverlap: true } })
    render()
    test.effects.find(effect => effect.callback.toString().includes('loadWorkspace'))!.callback()
    await Promise.resolve(); await Promise.resolve()
    expect(test.board.rooms[0]).toMatchObject(closed)
    expect(test.board.paused).toEqual({ '6': true, '7': true })
    const elements = render()
    expect(elements.filter(element => element.type === LiveTile).map(element => element.props.room.id)).toEqual(['7'])
    test.effects.find(effect => effect.callback.toString().includes('saveWorkspace'))!.callback()
    await Promise.resolve()
    expect(save.mock.calls.at(-1)![0].rooms[0].cardClosed).toBe(true)
    expect(load).toHaveBeenCalledTimes(1)
  })
  it('弹幕样式默认评论列表，显式切换滚动后保存；旧工作区缺省为评论列表且显式滚动偏好保留', async () => {
    const elements = render()
    const select = elements.find(element => element.type === ThemedSelect && element.props.label === '弹幕样式')!
    expect(select.props.value).toBe('comments')
    expect(select.props.options).toEqual([{ value: 'comments', label: '评论列表（默认）' }, { value: 'overlay', label: '滚动弹幕' }])
    select.props.onChange('overlay')
    expect(test.board.setDanmakuStyle).toHaveBeenCalledExactlyOnceWith('overlay')
    expect(test.board.paused).toEqual({ '6': true, '7': true })
    test.board.loaded = false
    const rooms = [{ ...test.board.rooms[0], danmakuEnabled: true, commentPreferences: { pinned: true, hideAfter: 60, opacity: 30, fontSize: 20 } }]
    load.mockResolvedValue({ ok: true, data: { version: 1, rooms, paused: { '6': true }, danmakuStyle: 'comments' } })
    render()
    test.effects.find(effect => effect.callback.toString().includes('loadWorkspace'))!.callback()
    await Promise.resolve(); await Promise.resolve()
    expect(test.board.danmakuStyle).toBe('comments')
    expect(test.board.paused).toEqual({ '6': true })
    expect(test.board.rooms[0].commentPreferences).toEqual(rooms[0].commentPreferences)
    render()
    test.effects.find(effect => effect.callback.toString().includes('saveWorkspace'))!.callback()
    await Promise.resolve()
    expect(save.mock.calls.at(-1)![0].danmakuStyle).toBe('comments')
    expect(save.mock.calls.at(-1)![0].rooms[0].commentPreferences.pinned).toBe(true)
  })
  it('旧工作区无样式时启动为评论列表，已保存的滚动选择则保持不变', async () => {
    test.board.loaded = false
    load.mockResolvedValueOnce({ ok: true, data: { version: 1, rooms: test.board.rooms, paused: { '6': true, '7': true } } })
    render(); test.effects.find(effect => effect.callback.toString().includes('loadWorkspace'))!.callback()
    await Promise.resolve(); await Promise.resolve()
    expect(test.board.danmakuStyle).toBe('comments')
    for (const style of ['comments', 'overlay'] as const) {
      test.board.loaded = false
      load.mockResolvedValueOnce({ ok: true, data: { version: 1, rooms: test.board.rooms, paused: test.board.paused, danmakuStyle: style } })
      render(); test.effects.find(effect => effect.callback.toString().includes('loadWorkspace'))!.callback()
      await Promise.resolve(); await Promise.resolve()
      expect(test.board.danmakuStyle).toBe(style)
    }
  })
  it('内嵌评论不再占用卡片外侧画布空间，按房间独立切换，不移动或缩放视频卡片', () => {
    test.board.danmakuStyle = 'comments'
    test.board.rooms = [{ ...test.board.rooms[0], x: 900, commentPreferences: { placement: 'outside' } }]
    const external = render().find(element => element.props.className === 'canvas-world')!.props.style.width
    const room = test.board.rooms[0]
    test.board.rooms = [{ ...room, commentPreferences: { placement: 'inside' } }]
    const inner = render().find(element => element.props.className === 'canvas-world')!.props.style.width
    expect(inner).toBeLessThan(external)
    expect(test.board.rooms[0]).toMatchObject({ x: room.x, y: room.y, width: room.width, height: room.height })
    test.board.rooms.push({ ...room, id: '8', x: 1600, commentPreferences: { placement: 'outside' } })
    expect(render().find(element => element.props.className === 'canvas-world')!.props.style.width).toBeGreaterThanOrEqual(1600 + room.width + 288)
  })
  it('评论面板位于卡片右侧的画布内，画布留出可滚动宽度；不改卡片位置或碰撞几何', () => {
    test.board.danmakuStyle = 'comments'; test.board.avoidOverlap = true
    test.board.rooms = [{ ...test.board.rooms[0], danmakuEnabled: true, x: 900 }]
    const room = { ...test.board.rooms[0] }
    const world = render().find(element => element.props.className === 'canvas-world')!
    expect(world.props.style.width).toBeGreaterThanOrEqual(room.x + room.width + 8 + 280)
    expect(test.board.rooms[0]).toEqual(room)
    test.board.rooms[0].cardClosed = true
    expect(render().find(element => element.props.className === 'canvas-world')!.props.style.width).toBeLessThan(world.props.style.width)
  })
  it('默认选流策略与侧栏展开状态写盘恢复，改变设置不修改播放/房间几何；旧工作区有安全默认', async () => {
    test.board.loaded = false
    load.mockResolvedValueOnce({ ok: true, data: { version: 1, rooms: test.board.rooms, paused: { '6': true, '7': true }, defaultQuality: 'high', sidebarOpen: false } })
    render(); test.effects.find(effect => effect.callback.toString().includes('loadWorkspace'))!.callback()
    await Promise.resolve(); await Promise.resolve()
    expect(test.board.defaultQuality).toBe('high'); expect(test.board.sidebarOpen).toBe(false)
    let elements = render()
    const quality = elements.find(element => element.type === ThemedSelect && element.props.label === '默认画质')!
    expect(quality.props.value).toBe('high'); quality.props.onChange('preview')
    expect(test.board.setDefaultQuality).toHaveBeenCalledExactlyOnceWith('preview')
    const sidebar = elements.find(element => element.type === 'button' && element.props['aria-label'] === '直播间列表')!
    expect(sidebar.props['aria-expanded']).toBe(false); sidebar.props.onClick()
    expect(test.board.setSidebarOpen).toHaveBeenCalledExactlyOnceWith(true)
    test.effects.find(effect => effect.callback.toString().includes('saveWorkspace'))!.callback(); await Promise.resolve()
    expect(save.mock.calls.at(-1)![0]).toMatchObject({ defaultQuality: 'high', sidebarOpen: false, paused: { '6': true, '7': true } })
    test.board.loaded = false; load.mockResolvedValueOnce({ ok: true, data: { version: 1, rooms: test.board.rooms } })
    render(); test.effects.find(effect => effect.callback.toString().includes('loadWorkspace'))!.callback()
    await Promise.resolve(); await Promise.resolve()
    expect(test.board.defaultQuality).toBe('preview'); expect(test.board.sidebarOpen).toBe(true)
  })
  it('进行中使用按下时固定的画布尺寸，ResizeObserver变化不改变预览舞台；滚动条保留稳定槽位', () => {
    test.board.avoidOverlap = true
    test.board.geometryGesture = { id: '6', intent: 'bottomRight', bounds: { width: 1000, height: 650 }, gap: 8, snapshot: test.board.rooms }
    test.board.viewport = { width: 992, height: 642 }
    const elements = render()
    const world = elements.find(element => element.props.className === 'canvas-world')!
    expect(world.props.style).toEqual({ width: 1000, height: 650 })
    const css = readFileSync(resolve('src/renderer/src/styles.css'), 'utf8')
    const viewport = /^\.canvas-viewport \{[^}]+\}/m.exec(css)![0]
    expect(viewport).toContain('scrollbar-gutter: stable')
    expect(viewport).toContain('overflow-anchor: none')
  })
})
