import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { BilibiliGuestDanmakuProvider } from '../src/main/danmaku/provider'
import type { RoomSocket } from '../src/main/room-entry/provider'
import { roomPacket } from '../src/main/room-entry/protocol'
import { brotliCompressSync } from 'node:zlib'

class Socket extends EventTarget implements RoomSocket {
  binaryType: BinaryType = 'blob'
  readyState = 0
  send = vi.fn()
  close = vi.fn()
  open() { this.dispatchEvent(new Event('open')) }
  reply(op: number, body: string) { this.dispatchEvent(new MessageEvent('message', { data: roomPacket(op, body) })) }
}
function fixture(options: { host?: string; code?: number; live?: number } = {}) {
  const sockets: Socket[] = []
  const create = vi.fn((_url: string, _headers: Record<string, string>) => { const ws = new Socket(); sockets.push(ws); return ws })
  const request = vi.fn(async (input: string | URL | Request, _init?: RequestInit) => {
    const path = new URL(String(input)).pathname
    const data = path.endsWith('room_init') ? { room_id: 123456, live_status: options.live ?? 1 }
      : path.endsWith('/spi') ? { b_3: 'test-guest-device-only' }
      : path.endsWith('/nav') ? { isLogin: false, wbi_img: { img_url: 'https://i0.hdslb.com/bfs/wbi/7cd084941338484aae1ad9425b84077c.png', sub_url: 'https://i0.hdslb.com/bfs/wbi/4932caff0ff746eab6f01bf08b70ac45.png' } }
      : { token: 'test-guest-token-only', host_list: [{ host: options.host ?? 'broadcastlv.chat.bilibili.com', wss_port: 443 }] }
    return Response.json({ code: path.endsWith('/nav') ? -101 : options.code ?? 0, data })
  })
  const provider = new BilibiliGuestDanmakuProvider(request, create), controller = new AbortController(), messages = vi.fn(), disconnected = vi.fn()
  return { provider, request, create, sockets, controller, messages, disconnected }
}
async function turns() { for (let i = 0; i < 50; i++) await Promise.resolve() }
async function start(f: ReturnType<typeof fixture>) {
  const pending = f.provider.connect('6', f.controller.signal, f.messages, f.disconnected)
  await turns(); expect(f.sockets).toHaveLength(1)
  const ws = f.sockets[0]; ws.open()
  return { ws, pending }
}
beforeEach(() => vi.useFakeTimers())
afterEach(() => vi.useRealTimers())

describe('游客弹幕主进程网络边界', () => {
  it('从匿名nav获得WBI键，uid=0，仅设备Cookie，无进房上报/账号/任务心跳；解析真实协议消息', async () => {
    const f = fixture(), { ws, pending } = await start(f)
    const auth = ws.send.mock.calls[0][0] as Buffer
    expect(JSON.parse(auth.subarray(16).toString())).toEqual({ uid: 0, roomid: 123456, protover: 3, buvid: 'test-guest-device-only', platform: 'web', type: 2, key: 'test-guest-token-only' })
    expect(f.create.mock.calls[0][1].Cookie).toBe('buvid3=test-guest-device-only')
    ws.reply(8, '{"code":0}'); const connection = await pending
    for (const [url, init] of f.request.mock.calls) {
      const path = new URL(String(url)).pathname
      expect(['/room/v1/Room/room_init', '/x/frontend/finger/spi', '/x/web-interface/nav', '/xlive/web-room/v1/index/getDanmuInfo']).toContain(path)
      expect(init?.method).toBe('GET'); expect(init?.credentials).toBe('omit'); expect(init?.redirect).toBe('error')
      const cookie = (init?.headers as Record<string, string>).Cookie
      expect(cookie).toBe(path.endsWith('getDanmuInfo') ? 'buvid3=test-guest-device-only' : undefined)
    }
    const raw = roomPacket(5, JSON.stringify({ cmd: 'DANMU_MSG', info: [[0, 1, 25, 16777215], '游客弹幕测试', [999, '平台公开昵称']] }))
    const compressed = Buffer.concat([roomPacket(5, ''), brotliCompressSync(raw)]); compressed.writeUInt32BE(compressed.length); compressed.writeUInt16BE(3, 6)
    ws.dispatchEvent(new MessageEvent('message', { data: compressed }))
    expect(f.messages).toHaveBeenCalledExactlyOnceWith([{ text: '游客弹幕测试', color: '#ffffff', username: '平台公开昵称' }])
    await vi.advanceTimersByTimeAsync(30000)
    expect(ws.send.mock.calls.map(([bytes]) => (bytes as Buffer).readUInt32BE(8))).toEqual([7, 2, 2])
    ws.reply(3, '1234'); connection.close()
    const sent = ws.send.mock.calls.length
    await vi.advanceTimersByTimeAsync(90000)
    expect(ws.send).toHaveBeenCalledTimes(sent); expect(ws.close).toHaveBeenCalledTimes(1)
    expect(f.disconnected).not.toHaveBeenCalled()
  })
  it('认证前不输出正文，认证失败/中止不借用账号；连接超时后无自动重连', async () => {
    const f = fixture(), { ws, pending } = await start(f)
    ws.reply(5, '{"cmd":"DANMU_MSG","info":[[],"not authenticated"]}')
    expect(f.messages).not.toHaveBeenCalled()
    const rejected = expect(pending).rejects.toThrow('认证失败')
    ws.reply(8, '{"code":-101}'); await rejected
    expect(ws.close).toHaveBeenCalledTimes(1); expect(f.create).toHaveBeenCalledTimes(1)
    const cancel = fixture(), started = await start(cancel)
    const cancelled = expect(started.pending).rejects.toThrow('取消')
    cancel.controller.abort(); await cancelled
    expect(started.ws.close).toHaveBeenCalledTimes(1)
    const timeout = fixture(), timed = await start(timeout)
    const failed = expect(timed.pending).rejects.toThrow('认证失败')
    await vi.advanceTimersByTimeAsync(12001); await failed
    expect(timed.ws.close).toHaveBeenCalledTimes(1)
    expect(timeout.create).toHaveBeenCalledTimes(1)
  })
  it('停止/无保活响应关闭，未知主机、未开播、风控和网络错误不会访问任意目标或泄漏数据', async () => {
    const f = fixture(), { ws, pending } = await start(f)
    ws.reply(8, '{"code":0}'); await pending
    await vi.advanceTimersByTimeAsync(90000)
    expect(ws.close).toHaveBeenCalledTimes(1); expect(f.disconnected).toHaveBeenCalledTimes(1)
    for (const options of [{ host: 'evil.com' }, { live: 0 }, { code: -352 }]) {
      const f = fixture(options)
      await expect(f.provider.connect('6', f.controller.signal, f.messages, f.disconnected)).rejects.toThrow()
      expect(f.create).not.toHaveBeenCalled()
    }
    const network = fixture()
    network.request.mockRejectedValueOnce(new Error('raw-secret-network-error'))
    await expect(network.provider.connect('6', network.controller.signal, network.messages, network.disconnected)).rejects.toThrow('平台暂不允许游客弹幕或网络不可用')
    expect(network.messages).not.toHaveBeenCalled()
  })
})
