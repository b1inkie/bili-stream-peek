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
import { Hint, ToggleSwitch } from '../src/renderer/src/ui'
import { LiveTile } from '../src/renderer/src/LiveTile'

type Element = ReactElement<any>
const nodes = (element: Element): Element[] => [element, ...[element.props.children].flat(Infinity).filter(child => child && typeof child === 'object').flatMap(nodes)]
const save = vi.fn(), load = vi.fn()
beforeEach(() => {
  test.effects = []; save.mockReset().mockResolvedValue({ ok: true, data: null }); load.mockReset()
  const rooms = [newTile('6', 0, 1000), { ...newTile('7', 1, 1000), x: 24 }]
  test.board = { rooms, paused: { '6': true, '7': true }, liveStatuses: {}, checkingStatus: {}, controlsOnFocus: true, shortcuts: defaultShortcuts(), loaded: true, avoidOverlap: false, arrangementGap: 8, geometryGesture: null, geometryPreview: null, viewport: { width: 1000, height: 650 }, setAvoidOverlap: vi.fn() }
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
  it('设置条目不再显示分隔线，实验警告只在提示内且保留原设置间距', () => {
    const css = readFileSync(resolve('src/renderer/src/styles.css'), 'utf8')
    const row = /^\.settings-toggle \{[^}]+\}/m.exec(css)![0]
    expect(row).not.toContain('border-top')
    expect(row).toContain('margin: 22px 0 0')
    expect(row).toContain('padding-top: 20px')
    expect(css).toMatch(/\.tooltip-warning \{[^}]*color: #f1c580;/)
    const elements = render()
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
    expect(save).toHaveBeenCalledWith({ version: 1, rooms: test.board.rooms, paused: test.board.paused, controlsOnFocus: true, shortcuts: test.board.shortcuts, avoidOverlap: true, arrangementGap: 8 })
    expect(save.mock.calls[0][0].rooms).not.toBe(test.board.geometryPreview)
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
