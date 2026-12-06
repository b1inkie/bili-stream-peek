import { afterEach, describe, expect, it, vi } from 'vitest'
import type { ReactElement } from 'react'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { newTile } from '../src/shared/layout'
import { sidebarStatusLabel } from '../src/shared/live-status'

const board = vi.hoisted(() => ({ state: null as any }))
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
function details(state: 'offline' | 'live' | undefined, phase: string, paused = false, error?: string) {
  board.state = {
    rooms: [{ ...newTile('6', 0, 1000), anchor: '测试主播', title: '测试标题' }],
    paused: { '6': paused }, playback: { '6': { phase, error } },
    liveStatuses: state ? { '6': { state, checkedAt: 1 } } : {}
  }
  const tree = SidebarRoomList({ selected: '', onSelect: vi.fn() }) as Element
  const hint = descendants(tree).find(element => element.props.className === 'room-details-tooltip')!
  return hint.props.label as Element
}
afterEach(() => { board.state = null })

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
  it('状态文字与图标共用红蓝紫灰主题色，选择器不被普通dd样式覆盖', () => {
    const css = readFileSync(resolve('src/renderer/src/styles.css'), 'utf8')
    for (const [status, token] of [['offline', 'offline'], ['live', 'live'], ['playing', 'peek'], ['unknown', 'unknown']]) {
      const rule = new RegExp(`\\.sidebar-live-status\\.${status},\\s*\\.room-details \\.room-status-value\\.${status}\\s*\\{\\s*color:\\s*var\\(--status-${token}\\);\\s*\\}`)
      expect(css).toMatch(rule)
    }
    expect(css).not.toContain('.room-details>p')
  })
})
