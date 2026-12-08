import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { ReactElement } from 'react'
import { newTile } from '../src/shared/layout'
import { defaultShortcuts } from '../src/shared/shortcuts'

const test = vi.hoisted(() => ({
  values: [] as any[], refs: [] as { current: any }[], stateIndex: 0, refIndex: 0,
  effects: [] as { callback: () => void | (() => void); deps?: unknown[] }[], board: null as any
}))
vi.mock('react', async original => ({
  ...await original<typeof import('react')>(),
  useState: (initial: unknown) => {
    const index = test.stateIndex++
    if (!(index in test.values)) test.values[index] = initial
    return [test.values[index], (value: any) => { test.values[index] = typeof value === 'function' ? value(test.values[index]) : value }]
  },
  useRef: (initial: unknown) => { const index = test.refIndex++; test.refs[index] ||= { current: initial }; return test.refs[index] },
  useEffect: (callback: () => void | (() => void), deps?: unknown[]) => test.effects.push({ callback, deps })
}))
vi.mock('../src/renderer/src/store', () => ({ useBoard: Object.assign((selector: (state: any) => unknown) => selector(test.board), { getState: () => test.board }) }))
vi.mock('../src/renderer/src/LiveTile', () => ({ LiveTile: () => null }))
import { App } from '../src/renderer/src/App'
import { LiveTile } from '../src/renderer/src/LiveTile'
import { SidebarRoomList } from '../src/renderer/src/SidebarRoomList'
import { IconButton } from '../src/renderer/src/ui'

type Element = ReactElement<any>
function descendants(element: Element): Element[] {
  return [element, ...[element.props.children].flat(Infinity).filter(child => child && typeof child === 'object').flatMap(descendants)]
}
function render() {
  test.stateIndex = 0; test.refIndex = 0; test.effects = []
  const nodes = descendants(App() as Element)
  return {
    sidebar: nodes.find(element => element.type === SidebarRoomList)!.props,
    cards: nodes.filter(element => element.type === LiveTile).map(element => element.props),
    refresh: nodes.find(element => element.type === IconButton && element.props.label === '刷新直播间')!.props,
    toast: nodes.find(element => element.props.className === 'toast')?.props.children,
    shortcut: test.effects.find(effect => effect.callback.toString().includes('addEventListener("keydown"') || effect.callback.toString().includes("addEventListener('keydown'"))!
  }
}
let active: unknown
const listeners = new Map<string, (event: any) => void>()
const captures = new Map<string, (event: any) => void>()
const tiles = new Map<string, { surface: any; querySelector: ReturnType<typeof vi.fn>; scrollIntoView: ReturnType<typeof vi.fn> }>()
const querySelector = vi.fn()
beforeEach(() => {
  test.values = []; test.refs = []; test.stateIndex = 0; test.refIndex = 0; test.effects = []
  listeners.clear(); captures.clear(); tiles.clear(); active = null
  const rooms = ['6', '7', '8', '9', '10'].map((id, index) => newTile(id, index, 1200))
  test.board = {
    rooms, paused: Object.fromEntries(rooms.map(room => [room.id, true])), liveStatuses: {}, checkingStatus: {},
    controlsOnFocus: true, shortcuts: defaultShortcuts(), loaded: true,
    openCard: vi.fn((id: string) => {
      test.board.rooms = test.board.rooms.map((room: { id: string }) => room.id === id ? { ...room, cardClosed: false } : room)
      test.board.paused = { ...test.board.paused, [id]: true }
    }),
    togglePlayback: vi.fn((id: string) => { if (test.board.rooms.some((room: { id: string }) => room.id === id)) test.board.paused = { ...test.board.paused, [id]: !test.board.paused[id] } })
  }
  for (const room of rooms) {
    const surface = { closest: () => null, focus: vi.fn(function(this: unknown) { active = this }) }
    tiles.set(room.id, { surface, querySelector: vi.fn(() => surface), scrollIntoView: vi.fn() })
  }
  querySelector.mockReset().mockImplementation((selector: string) => {
    const id = /^\[data-room-id="(\d+)"\]$/.exec(selector)?.[1]
    return id ? tiles.get(id) : null
  })
  vi.stubGlobal('document', { querySelector, get activeElement() { return active } })
  vi.stubGlobal('window', {
    addEventListener: (name: string, callback: (event: any) => void, capture?: boolean) => (capture ? captures : listeners).set(name, callback),
    removeEventListener: (name: string, _callback: (event: any) => void, capture?: boolean) => (capture ? captures : listeners).delete(name)
  })
})
afterEach(() => vi.unstubAllGlobals())
function space(target: unknown, patch = {}) {
  const event = { code: 'Space', ctrlKey: false, altKey: false, shiftKey: false, metaKey: false, target, defaultPrevented: false, ...patch,
    preventDefault: vi.fn(() => { event.defaultPrevented = true }), stopPropagation: vi.fn() }
  return event
}

describe('侧栏激活卡片后的Space与置顶', () => {
  it('只有蓝点和播放中房间时刷新仍可用，停播后蓝点变红叉，播放/暂停/声音/账号操作不受影响', async () => {
    test.board.rooms = test.board.rooms.slice(0, 2)
    test.board.paused = { '6': true, '7': false }
    test.board.playback = { '6': { phase: 'paused' }, '7': { phase: 'playing' } }
    test.board.liveStatuses = { '6': { state: 'live', checkedAt: 1 }, '7': { state: 'live', checkedAt: 1 } }
    test.board.setCheckingStatus = (id: string, value: boolean) => { if (value) test.board.checkingStatus[id] = true; else delete test.board.checkingStatus[id] }
    test.board.setLiveStatus = (id: string, value: unknown) => { test.board.liveStatuses = { ...test.board.liveStatuses, [id]: value } }
    const checkRoomStatus = vi.fn(async (_id: string) => ({ ok: true, data: { state: 'offline', checkedAt: Date.now() } }))
    const resolveRoom = vi.fn(), enter = vi.fn(), leave = vi.fn()
    vi.stubGlobal('window', { ...window, peek: { checkRoomStatus, resolveRoom, roomEntry: { enter, leave } } })
    const before = { rooms: test.board.rooms, paused: test.board.paused, playback: test.board.playback, playingStatus: test.board.liveStatuses['7'] }
    let view = render()
    expect(view.refresh.disabled).toBe(false)
    view.refresh.onClick()
    view.refresh.onClick() // 快速重复点击仍合并为一次查询。
    expect(render().refresh.disabled).toBe(true)
    for (let turn = 0; turn < 10; turn++) await Promise.resolve()
    view = render()
    expect(checkRoomStatus).toHaveBeenCalledExactlyOnceWith('6')
    expect(test.board.liveStatuses['6'].state).toBe('offline')
    expect(test.board.liveStatuses['7']).toBe(before.playingStatus)
    expect(view.refresh.disabled).toBe(false)
    expect(view.toast).toContain('已更新 1 个房间的开播状态，未自动播放')
    expect(test.board.rooms).toBe(before.rooms)
    expect(test.board.paused).toBe(before.paused)
    expect(test.board.playback).toBe(before.playback)
    for (const action of [resolveRoom, enter, leave, test.board.togglePlayback]) expect(action).not.toHaveBeenCalled()
    test.board.paused = { '6': false, '7': false }
    test.board.playback = { '6': { phase: 'playing' }, '7': { phase: 'playing' } }
    expect(render().refresh.disabled).toBe(true)
  })
  it('点击条目将焦点交给目标画面，Space切换对应卡片而非再次点击侧栏按钮', () => {
    let view = render()
    const originalRooms = test.board.rooms
    view.sidebar.onSelect('7')
    expect(tiles.get('7')!.surface.focus).toHaveBeenCalledWith({ preventScroll: true })
    expect(tiles.get('7')!.querySelector).toHaveBeenCalledWith('.video-surface')
    expect(tiles.get('7')!.scrollIntoView).toHaveBeenCalledWith({ block: 'nearest', inline: 'nearest', behavior: 'smooth' })
    expect(active).toBe(tiles.get('7')!.surface)
    expect(test.board.togglePlayback).not.toHaveBeenCalled()
    view = render()
    const cleanup = view.shortcut.callback()
    try {
      const event = space(active)
      listeners.get('keydown')!(event)
      expect(event.preventDefault).toHaveBeenCalledTimes(1)
      expect(test.board.togglePlayback).toHaveBeenCalledWith('7')
      expect(test.board.paused).toEqual({ '6': true, '7': false, '8': true, '9': true, '10': true })
      listeners.get('keydown')!(space(active))
      expect(test.board.paused['7']).toBe(true)
      expect(test.board.rooms).toBe(originalRooms)
    } finally { if (typeof cleanup === 'function') cleanup() }
  })
  it('连续选不同条目都置顶，层级无相等值，画布DOM顺序和几何不变化', () => {
    let view = render()
    const original = view.cards.map(card => ({ room: card.room, id: card.room.id }))
    for (const id of ['10', '6', '8', '7', '6', '9']) {
      view.sidebar.onSelect(id)
      view = render()
      const selected = view.cards.find(card => card.room.id === id)!
      expect(selected.selected).toBe(true)
      expect(selected.zIndex).toBeGreaterThan(Math.max(...view.cards.filter(card => card.room.id !== id).map(card => card.zIndex)))
      expect(new Set(view.cards.map(card => card.zIndex)).size).toBe(view.cards.length)
      expect(view.cards.map(card => card.room.id)).toEqual(original.map(card => card.id))
      view.cards.forEach((card, index) => expect(card.room).toBe(original[index].room))
    }
    expect(test.board.togglePlayback).not.toHaveBeenCalled()
  })
  it.each(['弹幕', '播放暂停', '静音', '进退房', '重连', '放大', '收起', '画质触发器', '自动排列', '大头钉', '透明度', '字体', '加载更早', '全部静音', '全部播放', '活动栏入口'])('鼠标点过%s后Space只切换激活卡片，不再原生点击原按钮', label => {
    let view = render()
    view.sidebar.onSelect('7'); view = render()
    const cleanup = view.shortcut.callback()
    try {
      const originalRooms = test.board.rooms
      const button = { label, closest: (selector: string) => selector.startsWith('button,') ? button : null }
      const click = vi.fn()
      captures.get('pointerdown')!({ target: button })
      const event = space(button)
      captures.get('keydown')!(event)
      if (!event.defaultPrevented) listeners.get('keydown')!(event)
      const up = space(button); captures.get('keyup')!(up)
      if (!event.defaultPrevented && !up.defaultPrevented) click()
      expect(click).not.toHaveBeenCalled()
      expect(test.board.togglePlayback).toHaveBeenCalledExactlyOnceWith('7')
      expect(test.board.paused).toEqual({ '6': true, '7': false, '8': true, '9': true, '10': true })
      expect(test.board.rooms).toBe(originalRooms)
      expect(event.stopPropagation).toHaveBeenCalledTimes(1)
      expect(up.preventDefault).toHaveBeenCalledTimes(1)
    } finally { if (typeof cleanup === 'function') cleanup() }
    expect(captures.size).toBe(0); expect(listeners.size).toBe(0)
  })
  it('音量/排列的悬停菜单不拦鼠标触发器后的Space，但菜单内的项、右键菜单及弹窗受保护', () => {
    let view = render(); view.sidebar.onSelect('7'); view = render()
    const cleanup = view.shortcut.callback()
    const button = { closest: (selector: string) => selector.startsWith('button,') ? button : null }
    try {
      // 仍存在role=menu的悬停浮层，但焦点在外面的按钮上，捕获阶段应播放。
      querySelector.mockImplementation((selector: string) => selector === '[role="dialog"],[role="menu"]' ? {} : null)
      captures.get('pointerdown')!({ target: button })
      const event = space(button); captures.get('keydown')!(event); captures.get('keyup')!(space(button))
      expect(event.defaultPrevented).toBe(true)
      expect(test.board.togglePlayback).toHaveBeenCalledExactlyOnceWith('7')
      test.board.togglePlayback.mockClear()
      const menuItem = { closest: (selector: string) => selector.startsWith('button,') || selector.startsWith('[role="dialog"]') ? {} : null }
      captures.get('pointerdown')!({ target: menuItem })
      const menuSpace = space(menuItem); captures.get('keydown')!(menuSpace)
      expect(menuSpace.defaultPrevented).toBe(false)
      querySelector.mockReturnValue({}) // 显式右键菜单或弹窗。
      captures.get('pointerdown')!({ target: button })
      const modalSpace = space(button); captures.get('keydown')!(modalSpace)
      expect(modalSpace.defaultPrevented).toBe(false)
      expect(test.board.togglePlayback).not.toHaveBeenCalled()
    } finally { if (typeof cleanup === 'function') cleanup() }
  })
  it('暂停引起effect重建时仍记住鼠标来源和被接管的keyup，切换卡片使用新的激活目标', () => {
    let view = render(); view.sidebar.onSelect('7'); view = render()
    let cleanup = view.shortcut.callback()
    try {
      const button = { closest: (selector: string) => selector.startsWith('button,') ? {} : null }
      captures.get('pointerdown')!({ target: button }); captures.get('keydown')!(space(button))
      if (typeof cleanup === 'function') cleanup()
      view = render(); cleanup = view.shortcut.callback()
      const up = space(button); captures.get('keyup')!(up)
      expect(up.defaultPrevented).toBe(true)
      view.sidebar.onSelect('8')
      if (typeof cleanup === 'function') cleanup()
      view = render(); cleanup = view.shortcut.callback()
      captures.get('keydown')!(space(button)); captures.get('keyup')!(space(button))
      expect(test.board.togglePlayback.mock.calls.map(([id]: [string]) => id)).toEqual(['7', '8'])
      expect(test.board.paused).toEqual({ '6': true, '7': false, '8': false, '9': true, '10': true })
    } finally { if (typeof cleanup === 'function') cleanup() }
  })
  it('长按、输入框、其他焦点按钮和弹出菜单仍受保护，失效条目不能抢焦点或置顶', () => {
    let view = render()
    view.sidebar.onSelect('7'); view = render()
    const cleanup = view.shortcut.callback()
    try {
      listeners.get('keydown')!(space(active, { repeat: true }))
      listeners.get('keydown')!(space({ closest: () => ({}) }))
      const button = { closest: (selector: string) => selector.startsWith('button,') ? {} : null }
      listeners.get('keydown')!(space(button))
      querySelector.mockImplementation(() => ({}))
      listeners.get('keydown')!(space(active))
      expect(test.board.togglePlayback).not.toHaveBeenCalled()
      const count = tiles.get('7')!.surface.focus.mock.calls.length
      view.sidebar.onSelect('deleted')
      expect(tiles.get('7')!.surface.focus).toHaveBeenCalledTimes(count)
      expect(render().cards.find(card => card.room.id === '7')!.selected).toBe(true)
    } finally { if (typeof cleanup === 'function') cleanup() }
  })
  it('收起后侧栏条目仍在，点击仅重开目标卡片并置顶聚焦，保持暂停', () => {
    test.board.rooms = test.board.rooms.map((room: { id: string }) => room.id === '7' ? { ...room, cardClosed: true } : room)
    let view = render()
    expect(view.cards.map(card => card.room.id)).not.toContain('7')
    const otherRoom = test.board.rooms[0]
    view.sidebar.onSelect('7')
    expect(test.board.openCard).toHaveBeenCalledExactlyOnceWith('7')
    expect(test.board.paused['7']).toBe(true)
    expect(test.board.togglePlayback).not.toHaveBeenCalled()
    view = render()
    const reopened = view.cards.find(card => card.room.id === '7')!
    expect(reopened.selected).toBe(true)
    expect(reopened.zIndex).toBeGreaterThan(Math.max(...view.cards.filter(card => card.room.id !== '7').map(card => card.zIndex)))
    expect(reopened.room.cardClosed).toBe(false)
    expect(test.board.rooms[0]).toBe(otherRoom)
    const before = test.board.openCard.mock.calls.length
    view.sidebar.onSelect('7')
    expect(test.board.openCard).toHaveBeenCalledTimes(before)
  })
  it('收起卡片会从画布移除但保留侧栏来源，其他卡片节点顺序与几何保持', () => {
    let view = render()
    const before = view.cards
    test.board.rooms = test.board.rooms.map((room: { id: string }) => room.id === '7' ? { ...room, cardClosed: true } : room)
    view = render()
    expect(test.board.rooms.map((room: { id: string }) => room.id)).toEqual(['6', '7', '8', '9', '10'])
    expect(view.cards.map(card => card.room.id)).toEqual(['6', '8', '9', '10'])
    view.cards.forEach(card => expect(card.room).toBe(before.find(old => old.room.id === card.room.id)!.room))
    expect(test.board.togglePlayback).not.toHaveBeenCalled()
  })
})
