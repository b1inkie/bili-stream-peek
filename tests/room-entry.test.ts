import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { randomUUID } from 'node:crypto'
import { entryAccountChoice } from '../src/shared/room-entry'
import type { AccountList, AccountSummary } from '../src/shared/accounts'
import { RoomEntryService } from '../src/main/room-entry/service'
import type { Credentials } from '../src/main/accounts/model'
import { AccountError } from '../src/main/accounts/model'
import { readRoomPackets, roomPacket, roomSocketURL, signRoomQuery } from '../src/main/room-entry/protocol'

const first: AccountSummary = { id: randomUUID(), name: '测试甲', uid: '123', state: 'saved', updatedAt: 1 }
const second: AccountSummary = { ...first, id: randomUUID(), name: '测试乙', uid: '456' }
function list(accounts = [first, second], autoEnterDefault?: boolean, activeId: string | null = first.id): AccountList { return { accounts, activeId, secureStorage: true, autoEnterDefault } }
const credentials: Credentials = { cookies: [{ name: 'SESSDATA', value: 'test-session' }, { name: 'bili_jct', value: 'test-csrf' }, { name: 'DedeUserID', value: '123' }], refreshToken: 'test-refresh' }
beforeEach(() => vi.useFakeTimers())
afterEach(() => vi.useRealTimers())

describe('进房账号选择规则', () => {
  it('多个账号默认询问，仅显式打开设置才使用默认账号，不因设置切换自动进房', () => {
    expect(entryAccountChoice(list())).toEqual({ kind: 'choose' })
    expect(entryAccountChoice(list(undefined, false))).toEqual({ kind: 'choose' })
    expect(entryAccountChoice(list(undefined, true))).toEqual({ kind: 'auto', accountId: first.id })
    expect(entryAccountChoice(list(undefined, true, second.id))).toEqual({ kind: 'auto', accountId: second.id })
  })
  it('只有一个可用账号直接使用，失效账号不自动选，默认不存在时不擅自选其他账号', () => {
    expect(entryAccountChoice(list([second]))).toEqual({ kind: 'auto', accountId: second.id })
    expect(entryAccountChoice(list([{ ...first, state: 'expired' }, second]))).toEqual({ kind: 'auto', accountId: second.id })
    expect(entryAccountChoice(list([], true))).toEqual({ kind: 'none' })
    expect(entryAccountChoice(list([{ ...first, state: 'expired' }]))).toEqual({ kind: 'none' })
    expect(entryAccountChoice(list(undefined, true, null))).toEqual({ kind: 'choose' })
  })
})
function fixture() {
  let valid = true
  const identity = { account: first, credentials, isCurrent: () => valid }
  const accounts = { roomIdentity: vi.fn(async () => identity) }
  const close = vi.fn(), provider = { enter: vi.fn(async (_roomId: string, _credentials: Credentials, _signal: AbortSignal, _disconnected: () => void) => ({ close })) }
  const service = new RoomEntryService(accounts, provider)
  return { service, accounts, provider, close, invalidate: () => { valid = false } }
}
describe('显式进退房会话', () => {
  it('不自动进房；同房同账号并发合并，平台连接成功才entered，DTO不含凭据', async () => {
    const f = fixture()
    expect(f.service.list()).toEqual([])
    expect(f.provider.enter).not.toHaveBeenCalled()
    const a = f.service.enter('6', first.id), b = f.service.enter('6', first.id)
    expect(f.service.list()[0].phase).toBe('entering')
    const [one, two] = await Promise.all([a, b])
    expect(one).toEqual(two)
    expect(one).toMatchObject({ roomId: '6', accountId: first.id, accountName: first.name, phase: 'entered' })
    expect(f.accounts.roomIdentity).toHaveBeenCalledTimes(1)
    expect(f.provider.enter).toHaveBeenCalledTimes(1)
    expect(await f.service.enter('6', first.id)).toEqual(one)
    for (const secret of ['test-session', 'test-refresh', 'credentials', 'cookies', 'SESSDATA']) expect(JSON.stringify(f.service.list())).not.toContain(secret)
    await expect(f.service.enter('6', second.id)).rejects.toThrow('先退出')
    expect(f.service.leave('6')).toBeNull()
    expect(f.close).toHaveBeenCalledTimes(1)
    expect(f.provider.enter.mock.calls[0][2].aborted).toBe(true)
    expect(f.service.list()).toEqual([])
    f.service.leave('6'); expect(f.close).toHaveBeenCalledTimes(1)
    f.service.dispose()
  })
  it('进房中取消拒绝晚到成功并释放连接，不留下假进入状态', async () => {
    const f = fixture()
    let done!: (value: { close: typeof f.close }) => void
    f.provider.enter.mockImplementationOnce(() => new Promise(resolve => { done = resolve }))
    const pending = f.service.enter('6', first.id)
    await Promise.resolve(); await Promise.resolve()
    f.service.leave('6')
    done({ close: f.close })
    await expect(pending).rejects.toThrow('取消')
    expect(f.close).toHaveBeenCalledTimes(1)
    expect(f.service.list()).toEqual([])
    f.service.dispose()
  })
  it('认证/网络失败不宣称成功，不自动重试，不保留会话', async () => {
    const f = fixture()
    f.provider.enter.mockRejectedValueOnce(new Error('unsafe raw credentials'))
    await expect(f.service.enter('6', first.id)).rejects.toThrow('进入直播间失败')
    expect(f.service.list()).toEqual([])
    expect(f.provider.enter).toHaveBeenCalledTimes(1)
    f.accounts.roomIdentity.mockRejectedValueOnce(new AccountError('账号已失效'))
    await expect(f.service.enter('6', first.id)).rejects.toThrow('账号已失效')
    expect(f.provider.enter).toHaveBeenCalledTimes(1)
    f.service.dispose()
  })
  it('断线、账号移除/更新、卡片收起/删除及退出应用都会释放，不影响其他房间会话', async () => {
    const f = fixture()
    await f.service.enter('6', first.id)
    f.provider.enter.mock.calls[0][3]()
    expect(f.service.list()).toEqual([])
    await f.service.enter('6', first.id); await f.service.enter('7', first.id)
    f.service.retain(['7'])
    expect(f.service.list().map(status => status.roomId)).toEqual(['7'])
    f.service.leaveAccount(second.id); expect(f.service.list()).toHaveLength(1)
    f.service.leaveAccount(first.id); expect(f.service.list()).toEqual([])
    await f.service.enter('8', first.id); f.invalidate(); await vi.advanceTimersByTimeAsync(1000)
    expect(f.service.list()).toEqual([])
    f.service.dispose()
    await expect(f.service.enter('6', first.id)).rejects.toThrow('关闭')
  })
})
describe('进房包与固定主机白名单', () => {
  it('只接受官方chat子域和固定TLS端口，拒绝任意地址/明文连接', () => {
    expect(roomSocketURL('broadcastlv.chat.bilibili.com', 443)).toBe('wss://broadcastlv.chat.bilibili.com:443/sub')
    expect(roomSocketURL('tx-bj-live-comet-01.chat.bilibili.com', 2245)).toContain(':2245/sub')
    for (const host of ['evil.com', 'chat.bilibili.com.evil.com', '127.0.0.1', 'a.chat.bilibili.com@evil.com', 'a.chat.bilibili.com/path']) expect(roomSocketURL(host, 443)).toBeUndefined()
    expect(roomSocketURL('broadcastlv.chat.bilibili.com', 80)).toBeUndefined()
  })
  it('编码认证与保活，解析合并响应，拒绝畸形包且不处理弹幕内容', () => {
    const auth = roomPacket(8, '{"code":0}'), heartbeat = roomPacket(3, '1234')
    expect(auth.readUInt32BE(0)).toBe(auth.length)
    expect(auth.readUInt16BE(4)).toBe(16)
    expect(readRoomPackets(Buffer.concat([auth, heartbeat]))).toEqual({ authenticated: true, heartbeat: true })
    expect(readRoomPackets(roomPacket(8, '{"code":-101}')).authenticated).toBe(false)
    expect(readRoomPackets(roomPacket(5, 'not parsed'))).toEqual({ heartbeat: false })
    expect(() => readRoomPackets(Buffer.alloc(2))).toThrow('异常数据')
    expect(() => readRoomPackets(roomPacket(8, 'bad json'))).toThrow('无效结果')
    expect(() => readRoomPackets(Buffer.alloc(2 * 1024 * 1024 + 1))).toThrow('异常数据')
  })
  it('WBI使用平台当前键及时间，过滤特殊字符、稳定排序，不访问键的图片URL', () => {
    const img = 'https://i0.hdslb.com/bfs/wbi/7cd084941338484aae1ad9425b84077c.png', sub = 'https://i0.hdslb.com/bfs/wbi/4932caff0ff746eab6f01bf08b70ac45.png'
    const query = signRoomQuery({ foo: '114', bar: '514', zab: '1919810' }, img, sub, 1702204169000)
    expect(query).toBe('bar=514&foo=114&wts=1702204169&zab=1919810&w_rid=8f6f2b5b3d485fe1886cec6a0be8c5d4')
    expect(signRoomQuery({ a: "空 格!'()*" }, img, sub, 0)).toContain('a=%E7%A9%BA%20%E6%A0%BC&wts=0')
    expect(() => signRoomQuery({}, '', sub)).toThrow('签名')
  })
})
