import { afterEach, describe, expect, it, vi } from 'vitest'
import type { ReactElement } from 'react'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { newTile } from '../src/shared/layout'
import { sidebarStatusLabel } from '../src/shared/live-status'
import { useRoomEntries } from '../src/renderer/src/room-entry-state'
import type { RoomEntryStatus } from '../src/shared/room-entry'

const board = vi.hoisted(() => ({ state: null as any }))
const entries = vi.hoisted(() => ({ state: { entries: {} as Record<string, RoomEntryStatus> } }))
vi.mock('../src/renderer/src/room-entry-state', () => ({
  useRoomEntries: Object.assign((selector: (state: unknown) => unknown) => selector(entries.state), { setState: (state: typeof entries.state) => { entries.state = state } }),
  observeRoomEntries: () => () => {}
}))
vi.mock('react', async original => ({
  ...await original<typeof import('react')>(),
  useRef: (current: unknown) => ({ current }),
  useState: (initial: unknown) => [initial, vi.fn()],
  useEffect: vi.fn()
}))
vi.mock('../src/renderer/src/store', () => ({ useBoard: Object.assign((selector: (state: any) => unknown) => selector(board.state), { getState: () => board.state }) }))
import { SidebarRoomList } from '../src/renderer/src/SidebarRoomList'

type Element = ReactElement<any>
function descendants(element: Element): Element[] {
  return [element, ...[element.props.children].flat(Infinity).filter(child => child && typeof child === 'object').flatMap(descendants)]
}
function text(element: Element): string {
  return [element.props.children].flat(Infinity).map(child => child == null || typeof child === 'boolean' ? '' : typeof child === 'object' ? text(child) : String(child)).join('')
}
function details(state: 'offline' | 'live' | undefined, phase: string, paused = false, error?: string, entry?: RoomEntryStatus, cardClosed = false) {
  useRoomEntries.setState({ entries: entry ? { '6': entry } : {} })
  board.state = {
    rooms: [{ ...newTile('6', 0, 1000), anchor: '测试主播', title: '测试标题', cardClosed }],
    paused: { '6': paused }, playback: { '6': { phase, error } },
    liveStatuses: state ? { '6': { state, checkedAt: 1 } } : {}
  }
  const tree = SidebarRoomList({ selected: '', onSelect: vi.fn() }) as Element
  const hint = descendants(tree).find(element => element.props.className === 'room-details-tooltip')!
  return hint.props.label as Element
}
afterEach(() => { board.state = null; useRoomEntries.setState({ entries: {} }) })

describe('条目提示统一状态行', () => {
  it('未开播只在状态行显示一次，去掉底部重复的主播暂未开播信息', () => {
    const content = details('offline', 'error', false, '主播暂未开播')
    const nodes = descendants(content)
    const status = nodes.find(element => element.props.className === 'room-status-value offline')!
    expect(text(status)).toBe('未开播')
    expect(text(content).match(/未开播/g)).toHaveLength(1)
    expect(text(content)).not.toContain('主播暂未开播')
    expect(nodes.some(element => element.type === 'p')).toBe(false)
  })
  it('开播状态更新后显示蓝色未播放，不能在底部保留旧下播或网络错误', () => {
    for (const error of ['主播暂未开播', '媒体连接中断，请点击重试']) {
      const content = details('live', 'error', false, error)
      expect(text(descendants(content).find(element => element.props.className === 'room-status-value live')!)).toBe('已开播，未播放')
      expect(text(content)).not.toContain(error)
      expect(board.state.playback['6'].error).toBe(error) // 仅清理展示，不清除播放器错误
    }
  })
  it('Peek、暂停和未知均使用各自状态，而不把播放失败强行当成未开播', () => {
    for (const [state, phase, paused, expected] of [
      ['live', 'playing', false, 'playing'],
      ['live', 'paused', true, 'live'],
      [undefined, 'error', false, 'unknown']
    ] as const) {
      const content = details(state, phase, paused)
      const status = descendants(content).find(element => element.props.className === `room-status-value ${expected}`)!
      expect(text(status)).toBe(sidebarStatusLabel[expected])
    }
  })
  it('状态文字与图标共用主题色，观看绿/陪伴琥珀的选择器不被普通dd样式覆盖', () => {
    const css = readFileSync(resolve('src/renderer/src/styles.css'), 'utf8')
    for (const [status, token] of [['offline', 'offline'], ['live', 'live'], ['playing', 'peek'], ['unknown', 'unknown'], ['entered', 'entered'], ['entered-playing', 'watching'], ['entered-paused', 'accompanying']]) {
      const rule = new RegExp(`\\.sidebar-live-status\\.${status},\\s*\\.room-details \\.room-status-value\\.${status}\\s*\\{\\s*color:\\s*var\\(--status-${token}\\);\\s*\\}`)
      expect(css).toMatch(rule)
    }
    expect(css).not.toContain('.room-details>p')
  })
  it('已进房分观看/暂停陪伴及绑定账号；进入中/退出/断线/收起均不残留假进房', () => {
    const entry: RoomEntryStatus = { roomId: '6', accountId: 'test-account', accountName: '测试进房账号', phase: 'entered' }
    for (const paused of [false, true]) {
      const content = details('live', paused ? 'paused' : 'playing', paused, undefined, entry)
      const expected = paused ? 'entered-paused' : 'entered-playing'
      expect(text(descendants(content).find(element => element.props.className === `room-status-value ${expected}`)!)).toBe(sidebarStatusLabel[expected])
      expect(text(content)).toContain('进房账号测试进房账号')
      expect(text(content)).not.toContain('Peek · 外部预览')
    }
    for (const phase of ['loading', 'error']) {
      const content = details('live', phase, false, undefined, entry)
      expect(text(descendants(content).find(element => element.props.className === 'room-status-value entered')!)).toBe('已进入直播间，暂未播放')
      expect(text(content)).not.toContain('正在观看')
    }
    const connecting = details('live', 'playing', false, undefined, { ...entry, phase: 'entering' })
    expect(text(connecting)).toContain('Peek · 外部预览')
    expect(text(connecting)).not.toContain('进房账号')
    const exited = details('live', 'playing', false)
    expect(text(exited)).toContain('Peek · 外部预览')
    expect(text(exited)).not.toContain('已进入直播间')
    const closed = details('live', 'paused', true, undefined, entry, true)
    expect(text(closed)).toContain('已开播，未播放')
    expect(text(closed)).not.toContain('进房账号')
    expect(board.state.paused['6']).toBe(true)
  })
})
