import { describe, expect, it, vi } from 'vitest'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import type { ReactElement } from 'react'
import { defaultShortcuts } from '../src/shared/shortcuts'

vi.mock('react', async original => ({
  ...await original<typeof import('react')>(),
  useState: (initial: unknown) => [initial, vi.fn()],
  useRef: (current: unknown) => ({ current }),
  useEffect: vi.fn()
}))
vi.mock('../src/renderer/src/store', () => ({ useBoard: Object.assign((selector: (state: unknown) => unknown) => selector({
  rooms: [], paused: {}, liveStatuses: {}, checkingStatus: {}, controlsOnFocus: true, shortcuts: defaultShortcuts()
}), { getState: vi.fn() }) }))
vi.mock('../src/renderer/src/LiveTile', () => ({ LiveTile: () => null }))
import { App } from '../src/renderer/src/App'
import { Hint, IconButton } from '../src/renderer/src/ui'
import { titlebarFocusEvents } from '../src/renderer/src/panel-focus'

type Element = ReactElement<any>
function descendants(element: Element): Element[] {
  return [element, ...[element.props.children].flat(Infinity).filter(child => child && typeof child === 'object').flatMap(descendants)]
}
function text(element: Element): string {
  return [element.props.children].flat(Infinity).map(child => child == null || typeof child === 'boolean' ? '' : typeof child === 'object' ? text(child) : String(child)).join('')
}
const css = readFileSync(resolve('src/renderer/src/styles.css'), 'utf8')

describe('提示可读性与侧栏操作说明', () => {
  it('共享提示使用13px/20px与高对比色，设置/菜单提示不再缩回更小字号', () => {
    expect(css).toContain('--hint-font-size: 13px; --hint-line-height: 20px;')
    const tooltip = /^\.tooltip \{[^}]+\}/m.exec(css)![0]
    expect(tooltip).toContain('font-size: var(--hint-font-size)')
    expect(tooltip).toContain('line-height: var(--hint-line-height)')
    expect(tooltip).toContain('color: var(--hint-text)')
    expect(tooltip).toContain('text-rendering: auto')
    expect(tooltip).toContain('pointer-events: none')
    for (const name of ['settings-hint', 'room-menu-hint']) {
      const rule = new RegExp(`^\\.${name} \\{[^}]+\\}`, 'm').exec(css)![0]
      expect(rule).not.toMatch(/font-size:|line-height:/)
    }
    const foreground = /--hint-text:\s*(#[0-9a-f]{6})/i.exec(css)![1]
    const background = /--hint-bg:\s*(#[0-9a-f]{6})/i.exec(css)![1]
    const luminance = (color: string) => {
      const channels = [1, 3, 5].map(index => parseInt(color.slice(index, index + 2), 16) / 255).map(channel => channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4)
      return channels[0] * 0.2126 + channels[1] * 0.7152 + channels[2] * 0.0722
    }
    expect((luminance(foreground) + 0.05) / (luminance(background) + 0.05)).toBeGreaterThan(7)
  })
  it('刷新保留按钮名称，提示说明只查未开播并且不自动播放，放在侧边快速显示', () => {
    const toolbar = descendants(App() as Element).find(element => element.props.role === 'toolbar' && element.props['aria-label'] === '直播间操作')!
    const refresh = descendants(toolbar).find(element => element.type === IconButton && element.props.label === '刷新直播间')!
    const title = descendants(refresh.props.hint).find(element => element.props.className === 'tooltip-title')!
    const description = descendants(refresh.props.hint).find(element => element.props.className === 'tooltip-description')!
    expect(text(title)).toBe('刷新直播间')
    expect(text(description)).toBe('检查未开播的直播间是否已开播，并更新列表状态。不会自动播放直播。')
    expect(refresh.props.hintSide).toBe('right')
    expect(refresh.props.hintDelayDuration).toBe(50)
    expect(refresh.props.hintClassName).toBe('sidebar-action-hint')
    const rendered = IconButton(refresh.props) as Element
    expect(rendered.type).toBe(Hint)
    expect(rendered.props.label).toBe(refresh.props.hint)
    expect(rendered.props.className).toBe('sidebar-action-hint')
    expect(rendered.props.children.props['aria-label']).toBe('刷新直播间')
    expect(rendered.props.children.props.hintClassName).toBeUndefined()
    expect(rendered.props.children.props.hintDelayDuration).toBeUndefined()
  })
  it('简单卡片按钮提示仍为操作名称，不要求描述或改变延迟和布局', () => {
    const rendered = IconButton({ label: '播放 6', hint: '播放', hintDelayDuration: 50, children: null }) as Element
    expect(rendered.props.label).toBe('播放')
    expect(rendered.props.delayDuration).toBe(50)
    expect(rendered.props.side).toBe('top')
    expect(rendered.props.children.props['aria-label']).toBe('播放 6')
  })
  it('顶栏实际挂载鼠标/键盘来源追踪，覆盖所有按钮及排列菜单，不改按钮点击操作', () => {
    const header = descendants(App() as Element).find(element => element.props.className === 'titlebar')!
    for (const [name, callback] of Object.entries(titlebarFocusEvents)) expect(header.props[name]).toBe(callback)
    const actions = descendants(header).filter(element => element.type === IconButton)
    expect(actions.map(element => element.props.label)).toEqual(['全部静音', '全部暂停', '添加直播间'])
    for (const action of actions) expect(typeof action.props.onClick).toBe('function')
  })
})
