import { afterEach, describe, expect, it, vi } from 'vitest'
import { mkdtemp, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { AccountService } from '../src/main/accounts/service'
import { AccountVault } from '../src/main/accounts/vault'
import { AccountError, SessionExpiredError, type Credentials } from '../src/main/accounts/model'

const directories: string[] = [], services: AccountService[] = []
afterEach(async () => { services.splice(0).forEach(service => service.dispose()); await Promise.all(directories.splice(0).map(directory => rm(directory, { recursive: true, force: true }))) })
function credentials(uid = '123', session = 'test-session'): Credentials {
  return { cookies: [{ name: 'SESSDATA', value: session }, { name: 'bili_jct', value: 'test-csrf' }, { name: 'DedeUserID', value: uid }], refreshToken: 'test-refresh' }
}
async function fixture() {
  const directory = await mkdtemp(join(tmpdir(), 'peek-account-service-')); directories.push(directory)
  const protector = { available: () => true, encrypt: (value: string) => Buffer.from(value), decrypt: (value: Buffer) => value.toString('utf8') }
  const file = join(directory, 'vault.json'), vault = new AccountVault(file, protector)
  const provider = {
    generate: vi.fn(async (_signal: AbortSignal) => ({ url: 'https://passport.bilibili.com/h5-app/passport/login/scan?qrcode_key=test', key: 'test-key' })),
    poll: vi.fn(async (_key: string, _signal: AbortSignal) => ({ state: 'success' as const, credentials: credentials() })),
    identity: vi.fn(async (value: Credentials, _signal: AbortSignal) => ({ uid: value.cookies.find(c => c.name === 'DedeUserID')!.value, name: '测试用户' }))
  }
  let time = 1000000
  const encode = vi.fn(async (_url: string) => 'data:image/png;base64,dGVzdA==')
  const service = new AccountService(vault, provider, encode, () => time); services.push(service)
  const login = async () => { const ticket = await service.startLogin(); const result = await service.pollLogin(ticket.id); if (result.state !== 'success') throw new Error('test'); return result.account }
  return { service, provider, vault, file, protector, encode, login, tick: (ms = 1500) => { time += ms } }
}

describe('可复用多账号登录用例', () => {
  it('扫码成功后保存，DTO不含凭据；重开无需扫码恢复，默认账号不变', async () => {
    const f = await fixture()
    const ticket = await f.service.startLogin()
    expect(Object.keys(ticket).sort()).toEqual(['expiresAt', 'id', 'image'])
    const result = await f.service.pollLogin(ticket.id)
    expect(result.state).toBe('success')
    const list = await f.service.list()
    expect(list.accounts[0]).toMatchObject({ uid: '123', name: '测试用户', state: 'valid' })
    expect(list.activeId).toBe(list.accounts[0].id)
    for (const secret of ['SESSDATA', 'test-session', 'test-refresh', 'test-key', 'cookies', 'credentials']) expect(JSON.stringify({ ticket, result, list })).not.toContain(secret)
    const reopened = new AccountService(new AccountVault(f.file, f.protector), f.provider, f.encode); services.push(reopened)
    const restored = await reopened.list()
    expect(restored.accounts[0]).toMatchObject({ uid: '123', name: '测试用户', state: 'saved' })
    expect(restored.activeId).toBe(list.activeId)
    expect(f.provider.generate).toHaveBeenCalledTimes(1)
    expect(await f.service.pollLogin(ticket.id)).toEqual(result)
    expect(f.provider.poll).toHaveBeenCalledTimes(1)
  })
  it('多个账号独立添加、切换和移除；重复扫码同UID更新凭据而非创建重复账号', async () => {
    const f = await fixture()
    const first = await f.login()
    f.provider.poll.mockResolvedValueOnce({ state: 'success', credentials: credentials('456', 'second-session') })
    const second = await f.login()
    expect(second.id).not.toBe(first.id)
    expect((await f.service.list()).accounts).toHaveLength(2)
    expect((await f.service.select(second.id)).activeId).toBe(second.id)
    f.provider.poll.mockResolvedValueOnce({ state: 'success', credentials: credentials('123', 'updated-session') })
    const renewed = await f.login()
    expect(renewed.id).toBe(first.id)
    const document = await f.vault.load()
    expect(document.accounts).toHaveLength(2)
    expect(document.accounts.find(account => account.uid === '123')!.credentials.cookies[0].value).toBe('updated-session')
    expect(document.accounts.find(account => account.uid === '456')!.credentials.cookies[0].value).toBe('second-session')
    const removed = await f.service.remove(second.id)
    expect(removed.activeId).toBe(first.id)
    expect(removed.accounts).toHaveLength(1)
    expect((await f.service.remove(first.id)).activeId).toBeNull()
  })
  it('确认失效标记expired但保留登录，网络错误标记unknown不假装登出', async () => {
    const f = await fixture(), account = await f.login()
    f.provider.identity.mockRejectedValueOnce(new SessionExpiredError('登录已失效'))
    const expired = await f.service.validate(account.id)
    expect(expired.accounts[0].state).toBe('expired')
    expect((await f.vault.load()).accounts).toHaveLength(1)
    f.provider.identity.mockRejectedValueOnce(new AccountError('网络失败'))
    await expect(f.service.validate(account.id)).rejects.toThrow('网络失败')
    expect((await f.service.list()).accounts[0].state).toBe('unknown')
    expect((await f.vault.load()).accounts[0].credentials).toEqual(credentials())
    expect((await f.service.validate(account.id)).accounts[0].state).toBe('valid')
  })
  it('同一轮并发poll只查一次，快速重复查询节流；超时过期不继续请求', async () => {
    const f = await fixture()
    let finish!: (value: any) => void
    f.provider.poll.mockImplementationOnce(() => new Promise(resolve => { finish = resolve }))
    const ticket = await f.service.startLogin()
    const a = f.service.pollLogin(ticket.id), b = f.service.pollLogin(ticket.id)
    await vi.waitFor(() => expect(f.provider.poll).toHaveBeenCalledTimes(1))
    finish({ state: 'waiting' })
    expect(await a).toEqual({ state: 'waiting' }); expect(await b).toEqual({ state: 'waiting' })
    expect(await f.service.pollLogin(ticket.id)).toEqual({ state: 'waiting' })
    expect(f.provider.poll).toHaveBeenCalledTimes(1)
    f.tick(181000)
    expect(await f.service.pollLogin(ticket.id)).toEqual({ state: 'expired' })
    expect(f.provider.poll).toHaveBeenCalledTimes(1)
  })
  it('取消/重开二维码不会把上一轮晚到的成功保存；取消中止网络', async () => {
    const f = await fixture()
    let finish!: (value: any) => void
    f.provider.poll.mockImplementationOnce(() => new Promise(resolve => { finish = resolve }))
    const old = await f.service.startLogin(), pending = f.service.pollLogin(old.id)
    await vi.waitFor(() => expect(f.provider.poll).toHaveBeenCalledTimes(1))
    await f.service.cancelLogin(old.id)
    expect(f.provider.poll.mock.calls[0][1].aborted).toBe(true)
    finish({ state: 'success', credentials: credentials() })
    expect(await pending).toEqual({ state: 'cancelled' })
    expect((await f.service.list()).accounts).toHaveLength(0)
    const latest = await f.service.startLogin()
    await f.service.cancelLogin(old.id)
    expect((await f.service.pollLogin(latest.id)).state).toBe('success')
  })
  it('成功票据只消费一次，身份查询临时失败后重试仍可完成保存', async () => {
    const f = await fixture(), ticket = await f.service.startLogin()
    f.provider.identity.mockRejectedValueOnce(new AccountError('验证网络失败'))
    await expect(f.service.pollLogin(ticket.id)).rejects.toThrow('验证网络失败')
    expect((await f.service.list()).accounts).toHaveLength(0)
    f.tick()
    expect((await f.service.pollLogin(ticket.id)).state).toBe('success')
    expect(f.provider.poll).toHaveBeenCalledTimes(1)
    expect(f.provider.identity).toHaveBeenCalledTimes(2)
  })
  it('磁盘保存失败不改变已公布账号，凭据保留可重试；非法ID拒绝', async () => {
    const f = await fixture(), ticket = await f.service.startLogin()
    const save = vi.spyOn(f.vault, 'save').mockRejectedValueOnce(new AccountError('磁盘只读'))
    await expect(f.service.pollLogin(ticket.id)).rejects.toThrow('磁盘只读')
    expect((await f.service.list()).accounts).toHaveLength(0)
    f.tick()
    expect((await f.service.pollLogin(ticket.id)).state).toBe('success')
    expect(save).toHaveBeenCalledTimes(2)
    expect(f.provider.poll).toHaveBeenCalledTimes(1)
    for (const id of ['../../bad', '', 'https://evil.com']) {
      await expect(f.service.select(id)).rejects.toThrow()
      await expect(f.service.remove(id)).rejects.toThrow()
      await expect(f.service.pollLogin(id)).rejects.toThrow()
    }
  })
  it('安全存储不可用拒绝申请登录，dispose取消请求而不销毁磁盘账号', async () => {
    const f = await fixture()
    vi.spyOn(f.vault, 'available').mockReturnValue(false)
    await expect(f.service.startLogin()).rejects.toThrow('安全存储不可用')
    expect(f.provider.generate).not.toHaveBeenCalled()
    vi.spyOn(f.vault, 'available').mockReturnValue(true)
    const account = await f.login()
    f.service.dispose()
    await expect(f.service.list()).rejects.toThrow('关闭')
    expect((await f.vault.load()).accounts[0].id).toBe(account.id)
  })
  it('自动默认账号进房设置默认关闭，加密保存并跨登录/重开保留；凭据租约仅限主进程且移除立即失效', async () => {
    const f = await fixture()
    expect((await f.service.list()).autoEnterDefault).toBe(false)
    await f.service.setAutoEnterDefault(true)
    const account = await f.login()
    expect((await f.service.list()).autoEnterDefault).toBe(true)
    const reopened = new AccountService(new AccountVault(f.file, f.protector), f.provider, f.encode); services.push(reopened)
    expect((await reopened.list()).autoEnterDefault).toBe(true)
    const lease = await f.service.roomIdentity(account.id, new AbortController().signal)
    expect(lease.credentials).toEqual(credentials())
    expect(lease.isCurrent()).toBe(true)
    expect(f.provider.identity).toHaveBeenCalledTimes(2)
    await f.service.remove(account.id)
    expect(lease.isCurrent()).toBe(false)
    expect((await f.service.list()).autoEnterDefault).toBe(true)
    await expect(f.service.roomIdentity(account.id, new AbortController().signal)).rejects.toThrow('不存在')
  })
})
