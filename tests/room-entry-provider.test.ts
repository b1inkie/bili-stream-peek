import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { BilibiliRoomEntryProvider, type RoomSocket } from '../src/main/room-entry/provider'
import { roomPacket } from '../src/main/room-entry/protocol'
import { AccountError, type Credentials } from '../src/main/accounts/model'
import { brotliCompressSync } from 'node:zlib'

const credentials: Credentials = { cookies: [{ name: 'SESSDATA', value: 'test-session-only' }, { name: 'bili_jct', value: 'test-csrf-only' }, { name: 'DedeUserID', value: '123' }], refreshToken: 'test-refresh-only' }
class Socket extends EventTarget implements RoomSocket {
  binaryType: BinaryType = 'blob'
  readyState = 0
  send = vi.fn()
  close = vi.fn(() => { this.readyState = 3 })
  open() { this.readyState = 1; this.dispatchEvent(new Event('open')) }
  reply(op: number, body: string) { this.dispatchEvent(new MessageEvent('message', { data: roomPacket(op, body) })) }
}
beforeEach(() => vi.useFakeTimers())
afterEach(() => vi.useRealTimers())
function fixture(options: { code?: number; host?: string; postCode?: number; navUid?: number; limit?: unknown } = {}) {
  const sockets: Socket[] = []
  const create = vi.fn((_url: string, _headers: Record<string, string>) => { const socket = new Socket(); sockets.push(socket); return socket })
  const request = vi.fn(async (input: string | URL | Request, _init?: RequestInit) => {
    const url = new URL(String(input))
    const data = url.pathname.endsWith('room_init') ? { room_id: 123456 }
      : url.pathname.endsWith('/spi') ? { b_3: 'test-buvid-identifier' }
      : url.pathname.endsWith('/nav') ? { isLogin: true, mid: options.navUid ?? 123, wbi_img: { img_url: 'https://i0.hdslb.com/bfs/wbi/7cd084941338484aae1ad9425b84077c.png', sub_url: 'https://i0.hdslb.com/bfs/wbi/4932caff0ff746eab6f01bf08b70ac45.png' } }
      : url.pathname.endsWith('getDanmuInfo') ? { token: 'test-room-token-only', host_list: [{ host: options.host ?? 'broadcastlv.chat.bilibili.com', wss_port: 443 }] }
      : url.pathname.endsWith('getInfoByUser') ? { property: { danmu: { length: options.limit ?? 40 } } }
      : {}
    return new Response(JSON.stringify({ code: url.pathname.endsWith('roomEntryAction') ? options.postCode ?? 0 : options.code ?? 0, data }))
  })
  const provider = new BilibiliRoomEntryProvider(request, create), controller = new AbortController(), disconnected = vi.fn(), messages = vi.fn()
  return { provider, request, create, sockets, controller, disconnected, messages }
}
async function turns() { for (let i = 0; i < 50; i++) await Promise.resolve() }
async function start(f: ReturnType<typeof fixture>) {
  const pending = f.provider.enter('6', credentials, f.controller.signal, f.disconnected, f.messages)
  await turns()
  expect(f.sockets).toHaveLength(1)
  const ws = f.sockets[0]
  ws.open()
  return { ws, pending }
}

describe('主进程固定进房网络适配器', () => {
  it('只向白名单发送匹配账号Cookie，认证回包前不成功、不发进入上报，成功后只发一次进入和连接保活', async () => {
    const f = fixture(), { ws, pending } = await start(f)
    expect(ws.binaryType).toBe('arraybuffer')
    const auth = ws.send.mock.calls[0][0] as Buffer
    expect(auth.readUInt32BE(8)).toBe(7)
    expect(JSON.parse(auth.subarray(16).toString())).toEqual({ uid: 123, roomid: 123456, protover: 3, buvid: 'test-buvid-identifier', platform: 'web', type: 2, key: 'test-room-token-only' })
    expect(f.create.mock.calls[0][0]).toBe('wss://broadcastlv.chat.bilibili.com:443/sub')
    expect(f.create.mock.calls[0][1].Cookie).toContain('buvid3=test-buvid-identifier')
    expect(f.request.mock.calls.some(([url]) => String(url).includes('roomEntryAction'))).toBe(false)
    ws.reply(8, '{"code":0}')
    const connection = await pending
    const post = f.request.mock.calls.find(([url]) => String(url).includes('roomEntryAction'))!
    expect(post[1]?.method).toBe('POST')
    expect(Object.fromEntries(post[1]?.body as URLSearchParams)).toEqual({ room_id: '123456', platform: 'pc', csrf_token: 'test-csrf-only', csrf: 'test-csrf-only', visit_id: '' })
    const danmu = f.request.mock.calls.find(([url]) => String(url).includes('getDanmuInfo'))!
    expect(String(danmu[0])).toMatch(/w_rid=[a-f0-9]{32}/)
    expect((danmu[1]?.headers as Record<string, string>).Cookie).toContain('SESSDATA=test-session-only')
    const anonymous = f.request.mock.calls.filter(([url]) => /room_init|finger\/spi/.test(String(url)))
    for (const [, init] of anonymous) expect((init?.headers as Record<string, string>).Cookie).toBeUndefined()
    for (const [, init] of f.request.mock.calls) { expect(init?.redirect).toBe('error'); expect(init?.credentials).toBe('omit') }
    await vi.advanceTimersByTimeAsync(30000)
    expect(ws.send.mock.calls.map(([packet]) => (packet as Buffer).readUInt32BE(8))).toEqual([7, 2, 2])
    expect(f.request.mock.calls.filter(([url]) => String(url).includes('roomEntryAction'))).toHaveLength(1)
    ws.reply(3, '1234')
    connection.close(); const sent = ws.send.mock.calls.length
    await vi.advanceTimersByTimeAsync(90000)
    expect(ws.send).toHaveBeenCalledTimes(sent)
    expect(ws.close).toHaveBeenCalledTimes(1)
    expect(f.disconnected).not.toHaveBeenCalled()
  })
  it('既有账号连接支持Brotli弹幕正文/昵称，认证前不输出，收弹幕不重复上报进房', async () => {
    const f = fixture(), { ws, pending } = await start(f)
    const raw = roomPacket(5, JSON.stringify({ cmd: 'DANMU_MSG', info: [[0, 1, 25, 16777215], '账号弹幕正文', [999, '平台返回昵称']] }))
    const compressed = Buffer.concat([roomPacket(5, ''), brotliCompressSync(raw)]); compressed.writeUInt32BE(compressed.length); compressed.writeUInt16BE(3, 6)
    ws.dispatchEvent(new MessageEvent('message', { data: compressed }))
    expect(f.messages).not.toHaveBeenCalled()
    ws.reply(8, '{"code":0}'); const connection = await pending
    ws.dispatchEvent(new MessageEvent('message', { data: compressed }))
    expect(f.messages).toHaveBeenCalledExactlyOnceWith([{ text: '账号弹幕正文', color: '#ffffff', username: '平台返回昵称' }])
    expect(f.request.mock.calls.filter(([url]) => String(url).includes('roomEntryAction'))).toHaveLength(1)
    connection.close()
    ws.dispatchEvent(new MessageEvent('message', { data: compressed }))
    expect(f.messages).toHaveBeenCalledTimes(1)
  })
  it('发送复用已选账号且将短房号解析为真实roomid，不重复进房/连接或把Cookie暴露给renderer', async () => {
    const f = fixture(), { ws, pending } = await start(f)
    ws.reply(8, '{"code":0}'); const connection = await pending
    await connection.send!('你好')
    const posts = f.request.mock.calls.filter(([url]) => String(url).endsWith('/msg/send'))
    expect(posts).toHaveLength(1)
    expect(Object.fromEntries(posts[0][1]?.body as URLSearchParams)).toMatchObject({ roomid: '123456', msg: '你好', csrf: 'test-csrf-only' })
    expect((posts[0][1]?.headers as Record<string, string>).Cookie).toContain('SESSDATA=test-session-only')
    expect(f.create).toHaveBeenCalledTimes(1)
    expect(f.request.mock.calls.filter(([url]) => String(url).includes('roomEntryAction'))).toHaveLength(1)
    connection.close()
    await expect(connection.send!('已关闭的连接')).rejects.toThrow('未发送')
    f.controller.abort()
    await expect(connection.send!('不应发送')).rejects.toThrow('未发送')
    expect(f.request.mock.calls.filter(([url]) => String(url).endsWith('/msg/send'))).toHaveLength(1)
  })
  it('认证拒绝、上报失败、无保活响应及取消均真实断开，且不泄露原始网络错误', async () => {
    let f = fixture(), started = await start(f)
    const rejected = expect(started.pending).rejects.toThrow('认证连接失败')
    started.ws.reply(8, '{"code":-101}')
    await rejected
    expect(started.ws.close).toHaveBeenCalledTimes(1)
    f = fixture({ postCode: -400 }); started = await start(f)
    const failed = expect(started.pending).rejects.toThrow('未接受')
    started.ws.reply(8, '{"code":0}'); await failed
    expect(started.ws.close).toHaveBeenCalledTimes(1)
    f = fixture(); started = await start(f)
    started.ws.reply(8, '{"code":0}'); await started.pending
    await vi.advanceTimersByTimeAsync(90000)
    expect(started.ws.close).toHaveBeenCalledTimes(1)
    expect(f.disconnected).toHaveBeenCalledTimes(1)
    f = fixture(); started = await start(f)
    const cancelled = expect(started.pending).rejects.toThrow('取消')
    f.controller.abort(); await cancelled
    expect(started.ws.close).toHaveBeenCalledTimes(1)
  })
  it('认证/进房成功后只对真实roomid以同账号读额度，发送闭包与返回额度一致，不把40字拦成20字', async () => {
    const f = fixture({ limit: 40 }), { ws, pending } = await start(f)
    expect(f.request.mock.calls.some(([url]) => String(url).includes('getInfoByUser'))).toBe(false)
    ws.reply(8, '{"code":0}'); const connection = await pending
    expect(connection.danmakuLimit).toEqual({ maxLength: 40, source: 'platform' })
    const [url, init] = f.request.mock.calls.find(([url]) => String(url).includes('getInfoByUser'))!
    expect(String(url)).toBe('https://api.live.bilibili.com/xlive/web-room/v1/index/getInfoByUser?room_id=123456')
    expect(init).toMatchObject({ method: 'GET', redirect: 'error', credentials: 'omit' })
    expect((init?.headers as Record<string, string>).Cookie).toContain('SESSDATA=test-session-only')
    await connection.send!('字'.repeat(40))
    await expect(connection.send!('字'.repeat(41))).rejects.toThrow('40字')
    expect(f.request.mock.calls.filter(([url]) => String(url).endsWith('/msg/send'))).toHaveLength(1)
    expect(f.create).toHaveBeenCalledTimes(1)
    connection.close()
  })
  it('获取无效额度仍可进房并明确回退20，发送闭包遵守回退额度', async () => {
    const f = fixture({ limit: -5 }), { ws, pending } = await start(f)
    ws.reply(8, '{"code":0}'); const connection = await pending
    expect(connection.danmakuLimit).toEqual({ maxLength: 20, source: 'fallback' })
    await expect(connection.send!('字'.repeat(21))).rejects.toThrow('20字')
    connection.close()
  })
  it('获取额度过程中退房/取消拒绝晚到成功并关闭认证连接，账号失效不以回退额度掩盖', async () => {
    const f = fixture()
    const original = f.request.getMockImplementation()!
    let finish!: (value: Response) => void
    f.request.mockImplementation(async (url, init) => String(url).includes('getInfoByUser') ? new Promise<Response>(resolve => { finish = resolve }) : original(url, init))
    const { ws, pending } = await start(f)
    ws.reply(8, '{"code":0}'); await turns()
    expect(f.request.mock.calls.some(([url]) => String(url).includes('getInfoByUser'))).toBe(true)
    const rejected = expect(pending).rejects.toThrow('已结束')
    f.controller.abort()
    finish(Response.json({ code: 0, data: { property: { danmu: { length: 40 } } } }))
    await rejected
    expect(ws.close).toHaveBeenCalledTimes(1)
    expect(f.request.mock.calls.some(([url]) => String(url).endsWith('/msg/send'))).toBe(false)
    const expired = fixture(), request = expired.request.getMockImplementation()!
    expired.request.mockImplementation(async (url, init) => String(url).includes('getInfoByUser') ? Response.json({ code: -101, message: 'raw secret' }) : request(url, init))
    const startExpired = await start(expired)
    const failed = expect(startExpired.pending).rejects.toThrow('失效')
    startExpired.ws.reply(8, '{"code":0}'); await failed
    expect(startExpired.ws.close).toHaveBeenCalledTimes(1)
  })
  it('不访问任意WebSocket地址；账号不匹配、接口异常及401/重定向不会继续上报', async () => {
    const host = fixture({ host: 'evil.com' })
    await expect(host.provider.enter('6', credentials, host.controller.signal, host.disconnected)).rejects.toThrow('受信任')
    expect(host.create).not.toHaveBeenCalled()
    const mismatch = fixture({ navUid: 456 })
    await expect(mismatch.provider.enter('6', credentials, mismatch.controller.signal, mismatch.disconnected)).rejects.toThrow('失效')
    expect(mismatch.create).not.toHaveBeenCalled()
    const network = fixture()
    network.request.mockRejectedValueOnce(new Error('SESSDATA=test-session-only unsafe raw error'))
    await expect(network.provider.enter('6', credentials, network.controller.signal, network.disconnected)).rejects.toThrow('无法连接进房服务')
    for (const status of [302, 401]) {
      const f = fixture()
      f.request.mockResolvedValueOnce(new Response(null, { status }))
      await expect(f.provider.enter('6', credentials, f.controller.signal, f.disconnected)).rejects.toThrow('拒绝')
      expect(f.create).not.toHaveBeenCalled()
    }
    expect(new AccountError('safe').message).not.toContain('test-session-only')
  })
  it('连接超时或坏包不进入、不建立任务心跳/自动重连', async () => {
    const f = fixture(), { ws, pending } = await start(f)
    const failed = expect(pending).rejects.toThrow('认证连接失败')
    await vi.advanceTimersByTimeAsync(12001); await failed
    expect(ws.close).toHaveBeenCalledTimes(1)
    expect(f.request.mock.calls.some(([url]) => /heartbeat|roomEntryAction/i.test(String(url)))).toBe(false)
    expect(f.create).toHaveBeenCalledTimes(1)
  })
})
