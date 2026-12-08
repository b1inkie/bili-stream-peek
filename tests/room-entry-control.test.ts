import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { randomUUID } from 'node:crypto'
import type { ReactElement } from 'react'
import type { AccountList } from '../src/shared/accounts'
import type { RoomEntryStatus } from '../src/shared/room-entry'

const hooks = vi.hoisted(() => ({ values: [] as any[], refs: [] as { current: any }[], index: 0, refIndex: 0, effects: [] as (() => void | (() => void))[], status: undefined as RoomEntryStatus | undefined, refresh: vi.fn(), observe: vi.fn(() => vi.fn()) }))
vi.mock('react', async original => ({ ...await original<typeof import('react')>(),
  useState: (initial: unknown) => { const index = hooks.index++; if (!(index in hooks.values)) hooks.values[index] = initial; return [hooks.values[index], (value: unknown) => { hooks.values[index] = value }] },
  useRef: (initial: unknown) => { const index = hooks.refIndex++; hooks.refs[index] ||= { current: initial }; return hooks.refs[index] },
  useEffect: (effect: () => void | (() => void)) => hooks.effects.push(effect)
}))
vi.mock('../src/renderer/src/room-entry-state', () => ({ useRoomEntries: (selector: (state: unknown) => unknown) => selector({ entries: { '6': hooks.status } }), observeRoomEntries: hooks.observe, refreshRoomEntries: hooks.refresh }))
import { RoomEntryControl } from '../src/renderer/src/RoomEntryControl'
import { Button, IconButton, Modal } from '../src/renderer/src/ui'
import { RoomPresenceIcon } from '../src/renderer/src/RoomPresenceIcon'
import { requestRoomEntry } from '../src/renderer/src/room-entry-request'

type Element = ReactElement<any>
const nodes = (element: Element): Element[] => [element, ...[element.props.children].flat(Infinity).filter(child => child && typeof child === 'object').flatMap(nodes)]
const first = { id: randomUUID(), uid: '123', name: '测试甲', state: 'saved' as const, updatedAt: 1 }, second = { ...first, id: randomUUID(), uid: '456', name: '测试乙' }
const accounts: AccountList = { accounts: [first, second], activeId: first.id, secureStorage: true }
const api = { list: vi.fn(), enter: vi.fn(), leave: vi.fn() }, list = vi.fn()
function render(patch: Partial<Parameters<typeof RoomEntryControl>[0]> = {}) {
  hooks.index = 0; hooks.refIndex = 0; hooks.effects = []
  const elements = nodes(RoomEntryControl({ roomId: '6', ...patch }) as Element)
  return { trigger: elements.find(element => element.type === IconButton)!.props, modal: elements.find(element => element.type === Modal)!.props, choices: elements.filter(element => element.type === Button && element.props.className === 'room-entry-account').map(element => element.props), alerts: elements.filter(element => element.props.role === 'alert').map(element => element.props.children) }
}
async function turns() { for (let i = 0; i < 25; i++) await Promise.resolve() }
beforeEach(() => {
  hooks.values = []; hooks.refs = []; hooks.index = 0; hooks.refIndex = 0; hooks.effects = []; hooks.status = undefined
  hooks.refresh.mockReset(); hooks.observe.mockClear(); list.mockReset()
  for (const method of Object.values(api)) method.mockReset()
  list.mockResolvedValue({ ok: true, data: accounts })
  api.enter.mockImplementation(async (_roomId: string, accountId: string) => { hooks.status = { roomId: '6', accountId, accountName: accountId === first.id ? first.name : second.name, phase: 'entered' }; return { ok: true, data: hooks.status } })
  api.leave.mockImplementation(async () => { hooks.status = undefined; return { ok: true, data: null } })
  vi.stubGlobal('window', { peek: { accounts: { list }, roomEntry: api } })
})
afterEach(() => vi.unstubAllGlobals())

describe('卡片显式进房按钮', () => {
  it('初次渲染/挂载不进房；多账号先选择，选择不修改默认账号；进入后按钮变退出', async () => {
    let view = render()
    hooks.effects[0]()
    expect(view.trigger.label).toBe('进入该直播间 6')
    expect(view.trigger['aria-pressed']).toBe(false)
    expect(api.enter).not.toHaveBeenCalled()
    view.trigger.onClick(); await turns(); view = render()
    expect(view.modal.open).toBe(true)
    expect(view.choices).toHaveLength(2)
    expect(api.enter).not.toHaveBeenCalled()
    view.choices[1].onClick(); await turns(); view = render()
    expect(api.enter).toHaveBeenCalledExactlyOnceWith('6', second.id)
    expect(view.modal.open).toBe(false)
    expect(view.trigger.label).toBe('退出该直播间 6')
    expect(view.trigger.className).toContain('is-entered')
    view.trigger.onClick(); await turns(); view = render()
    expect(api.leave).toHaveBeenCalledExactlyOnceWith('6')
    expect(view.trigger.label).toBe('进入该直播间 6')
  })
  it.each([false, true])('只有一个账号或设置自动默认为%s时不询问，重复点击不重复进入', async auto => {
    list.mockResolvedValue({ ok: true, data: auto ? { ...accounts, autoEnterDefault: true, activeId: second.id } : { ...accounts, accounts: [first] } })
    const view = render()
    view.trigger.onClick(); view.trigger.onClick(); await turns()
    expect(api.enter).toHaveBeenCalledExactlyOnceWith('6', auto ? second.id : first.id)
    expect(render().modal.open).toBe(false)
  })
  it('没有有效账号提示去活动栏登录，失败不进入；缺少新preload提示受管重启而不调任意网络', async () => {
    list.mockResolvedValueOnce({ ok: true, data: { ...accounts, accounts: [] } })
    render().trigger.onClick(); await turns()
    expect(render().alerts[0]).toContain('活动栏')
    expect(api.enter).not.toHaveBeenCalled()
    vi.stubGlobal('window', { peek: { accounts: { list } } })
    render().trigger.onClick(); await turns()
    expect(render().alerts[0]).toContain('Portkeeper')
  })
  it('进房失败保留选择供重试，不切换成退出；关闭选择期间可取消晚到进房', async () => {
    render().trigger.onClick(); await turns()
    api.enter.mockResolvedValueOnce({ ok: false, error: '平台未接受' })
    render().choices[0].onClick(); await turns()
    expect(render().alerts).toContain('平台未接受')
    expect(render().trigger.label).toBe('进入该直播间 6')
    let done!: (value: unknown) => void
    api.enter.mockImplementationOnce(() => new Promise(resolve => { done = resolve }))
    render().choices[1].onClick(); await turns()
    render().modal.onOpenChange(false); await turns()
    expect(api.leave).toHaveBeenCalledWith('6')
    done({ ok: true, data: { roomId: '6', accountId: second.id, accountName: second.name, phase: 'entered' } }); await turns()
    expect(render().modal.open).toBe(false)
    expect(render().trigger.label).toBe('进入该直播间 6')
  })
  it('发送引导显式复用进房账号选择，不自动进入或切换已进入的账号', async () => {
    render()
    const unsubscribe = hooks.effects[1]()
    try {
      expect(list).not.toHaveBeenCalled(); expect(api.enter).not.toHaveBeenCalled()
      requestRoomEntry('7'); await turns()
      expect(list).not.toHaveBeenCalled()
      requestRoomEntry('6'); await turns()
      expect(render().modal.open).toBe(true)
      expect(api.enter).not.toHaveBeenCalled()
      render().choices[1].onClick(); await turns()
      expect(api.enter).toHaveBeenCalledExactlyOnceWith('6', second.id)
    } finally { if (typeof unsubscribe === 'function') unsubscribe() }
    render()
    const stop = hooks.effects[1]()
    try { requestRoomEntry('6'); await turns(); expect(api.leave).not.toHaveBeenCalled(); expect(api.enter).toHaveBeenCalledTimes(1) }
    finally { if (typeof stop === 'function') stop() }
  })
  it('卡片和侧栏共用小人播放/暂停图标，切换展示状态不进房、不退房或请求账号', () => {
    hooks.status = { roomId: '6', accountId: first.id, accountName: first.name, phase: 'entered' }
    for (const [paused, playbackPhase, expected] of [[false, 'playing', 'entered-playing'], [true, 'playing', 'entered-paused'], [true, 'paused', 'entered-paused'], [false, 'loading', 'entered'], [false, 'error', 'entered']] as const) {
      const view = render({ paused, playbackPhase })
      expect(view.trigger.label).toBe('退出该直播间 6')
      expect(view.trigger.className).toContain(expected)
      expect(view.trigger.children.type).toBe(RoomPresenceIcon)
      expect(view.trigger.children.props.status).toBe(expected)
    }
    expect(api.enter).not.toHaveBeenCalled()
    expect(api.leave).not.toHaveBeenCalled()
    expect(list).not.toHaveBeenCalled()
  })
})
