import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { ReactElement } from 'react'
import { randomUUID } from 'node:crypto'
import type { AccountList } from '../src/shared/accounts'

const hooks = vi.hoisted(() => ({ values: [] as any[], refs: [] as { current: any }[], index: 0, refIndex: 0, effects: [] as (() => void | (() => void))[] }))
vi.mock('react', async original => ({ ...await original<typeof import('react')>(),
  useState: (initial: unknown) => { const i = hooks.index++; if (!(i in hooks.values)) hooks.values[i] = initial; return [hooks.values[i], (value: unknown) => { hooks.values[i] = value }] },
  useRef: (value: unknown) => { const i = hooks.refIndex++; hooks.refs[i] ||= { current: value }; return hooks.refs[i] },
  useEffect: (effect: () => void | (() => void)) => hooks.effects.push(effect)
}))
import { AccountsPanel } from '../src/renderer/src/AccountsPanel'
import { Button, IconButton, ToggleSwitch } from '../src/renderer/src/ui'

type Element = ReactElement<any>
const nodes = (element: Element): Element[] => [element, ...[element.props.children].flat(Infinity).filter(child => child && typeof child === 'object').flatMap(nodes)]
const text = (element: Element): string => [element.props.children].flat(Infinity).map(child => !child || typeof child === 'boolean' ? '' : typeof child === 'object' ? text(child) : String(child)).join('')
const api = { list: vi.fn(), startLogin: vi.fn(), pollLogin: vi.fn(), cancelLogin: vi.fn(), select: vi.fn(), remove: vi.fn(), validate: vi.fn(), setAutoEnterDefault: vi.fn() }
const first = { id: randomUUID(), uid: '123', name: '测试账号甲', state: 'saved' as const, updatedAt: 1 }
const second = { id: randomUUID(), uid: '456', name: '测试账号乙', state: 'saved' as const, updatedAt: 1 }
const empty: AccountList = { accounts: [], activeId: null, secureStorage: true }
let cleanup: (() => void) | undefined
function render() { hooks.index = 0; hooks.refIndex = 0; hooks.effects = []; return nodes(AccountsPanel() as Element) }
const findButton = (elements: Element[], label: string) => elements.find(element => element.type === Button && text(element).includes(label))!.props
const icon = (elements: Element[], label: string) => elements.find(element => element.type === IconButton && element.props.label === label)!.props
async function settle() { for (let i = 0; i < 12; i++) await Promise.resolve() }
async function mount() { render(); cleanup = hooks.effects[0]() || undefined; await settle() }
beforeEach(() => {
  hooks.values = []; hooks.refs = []; hooks.index = 0; hooks.refIndex = 0; cleanup = undefined
  for (const method of Object.values(api)) method.mockReset()
  api.list.mockResolvedValue({ ok: true, data: empty })
  api.startLogin.mockResolvedValue({ ok: true, data: { id: randomUUID(), image: 'data:image/png;base64,dGVzdA==', expiresAt: Date.now() + 180000 } })
  api.pollLogin.mockResolvedValue({ ok: true, data: { state: 'waiting' } })
  api.cancelLogin.mockResolvedValue({ ok: true, data: null })
  vi.stubGlobal('window', { peek: { accounts: api } })
  vi.useFakeTimers()
})
afterEach(() => { cleanup?.(); vi.useRealTimers(); vi.unstubAllGlobals() })

describe('账号管理界面', () => {
  it('打开只恢复账号列表，不申请二维码或操作播放器；用户点击后才生成并轮询', async () => {
    await mount()
    expect(api.list).toHaveBeenCalledTimes(1)
    expect(api.startLogin).not.toHaveBeenCalled()
    findButton(render(), '添加账号').onClick(); await settle()
    expect(api.startLogin).toHaveBeenCalledTimes(1)
    expect(render().find(element => element.type === 'img')!.props.src).toMatch(/^data:image\/png/)
    expect(api.pollLogin).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(1200)
    expect(api.pollLogin).toHaveBeenCalledTimes(1)
    await vi.advanceTimersByTimeAsync(1500)
    expect(api.pollLogin).toHaveBeenCalledTimes(2)
    icon(render(), '取消扫码登录').onClick(); await settle()
    expect(api.cancelLogin).toHaveBeenCalledTimes(1)
    await vi.advanceTimersByTimeAsync(10000)
    expect(api.pollLogin).toHaveBeenCalledTimes(2)
    expect(render().some(element => element.type === 'img')).toBe(false)
  })
  it('成功后刷新已保存账号并移除二维码，状态失败后可重试而不无限轮询', async () => {
    await mount()
    api.pollLogin.mockResolvedValueOnce({ ok: false, error: '连接暂时失败' }).mockResolvedValueOnce({ ok: true, data: { state: 'success', account: first } })
    findButton(render(), '添加账号').onClick(); await settle()
    await vi.advanceTimersByTimeAsync(1200)
    expect(render().some(element => element.props.role === 'alert' && text(element).includes('连接暂时失败'))).toBe(true)
    await vi.advanceTimersByTimeAsync(5000)
    expect(api.pollLogin).toHaveBeenCalledTimes(1)
    api.list.mockResolvedValue({ ok: true, data: { accounts: [first], activeId: first.id, secureStorage: true } })
    const retry = render().find(element => element.type === 'button' && text(element) === '重试查询')!
    retry.props.onClick(); await settle()
    expect(api.pollLogin).toHaveBeenCalledTimes(2)
    expect(render().some(element => element.type === 'img')).toBe(false)
    expect(text(render()[0])).toContain('下次打开无需再次扫码')
    expect(findButton(render(), '添加账号').disabled).toBe(false)
    expect(icon(render(), `验证${first.name}登录状态`)).toBeDefined()
  })
  it('切换和移除都需明确操作，移除先确认；关闭弹窗停止二维码轮询', async () => {
    const data = { accounts: [first, second], activeId: first.id, secureStorage: true }
    api.list.mockResolvedValue({ ok: true, data })
    api.select.mockResolvedValue({ ok: true, data: { ...data, activeId: second.id } })
    api.remove.mockResolvedValue({ ok: true, data: { ...data, accounts: [second], activeId: second.id } })
    await mount()
    icon(render(), `将${second.name}设为默认账号`).onClick(); await settle()
    expect(api.select).toHaveBeenCalledWith(second.id)
    icon(render(), `移除${first.name}`).onClick()
    expect(api.remove).not.toHaveBeenCalled()
    const confirmation = render().find(element => element.props.className === 'account-remove-confirm')!
    findButton(nodes(confirmation), '移除').onClick(); await settle()
    expect(api.remove).toHaveBeenCalledWith(first.id)
    findButton(render(), '添加账号').onClick(); await settle()
    const id = hooks.refs[1].current
    cleanup?.(); cleanup = undefined
    expect(api.cancelLogin).toHaveBeenCalledWith(id)
    await vi.advanceTimersByTimeAsync(10000)
    expect(api.pollLogin).not.toHaveBeenCalled()
  })
  it('生成期间关闭，晚到二维码立即取消、不重新挂载；加密不可用拒绝新增', async () => {
    await mount()
    let done!: (value: unknown) => void
    api.startLogin.mockImplementationOnce(() => new Promise(resolve => { done = resolve }))
    findButton(render(), '添加账号').onClick(); await settle()
    cleanup?.(); cleanup = undefined
    const id = randomUUID()
    done({ ok: true, data: { id, image: 'data:image/png;base64,dGVzdA==', expiresAt: Date.now() + 180000 } })
    await settle()
    expect(api.cancelLogin).toHaveBeenCalledWith(id)
    expect(api.pollLogin).not.toHaveBeenCalled()
    hooks.values = []; hooks.refs = []; api.list.mockResolvedValue({ ok: true, data: { ...empty, secureStorage: false } })
    await mount()
    expect(findButton(render(), '添加账号').disabled).toBe(true)
    expect(render().some(element => element.props.role === 'alert' && text(element).includes('不会将凭据写成明文'))).toBe(true)
  })
  it('账号面板新增自动默认账号进房设置，默认关闭，显式操作才持久化，失败不假装打开', async () => {
    await mount()
    const control = () => render().find(element => element.type === ToggleSwitch)!.props
    expect(control().checked).toBe(false)
    expect(control().label).toBe('进入直播间时不询问，自动使用默认账号')
    expect(api.setAutoEnterDefault).not.toHaveBeenCalled()
    api.setAutoEnterDefault.mockResolvedValueOnce({ ok: false, error: '无法保存' })
    control().onCheckedChange(true); await settle()
    expect(control().checked).toBe(false)
    expect(text(render()[0])).toContain('无法保存')
    api.setAutoEnterDefault.mockResolvedValueOnce({ ok: true, data: { ...empty, autoEnterDefault: true } })
    control().onCheckedChange(true); await settle()
    expect(api.setAutoEnterDefault).toHaveBeenLastCalledWith(true)
    expect(control().checked).toBe(true)
    expect(api.startLogin).not.toHaveBeenCalled()
  })
})
