import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { randomUUID } from 'node:crypto'
import { DANMAKU_SEND_LIMIT, DANMAKU_SEND_MAX_LIMIT, danmakuSendSchema, danmakuTextProblem, resolveDanmakuSendLimit } from '../src/shared/danmaku-send'
import { BilibiliDanmakuSender } from '../src/main/danmaku/sender'
import { AccountError, SessionExpiredError, type Credentials } from '../src/main/accounts/model'
import { RoomEntryService } from '../src/main/room-entry/service'
import type { RoomEntryProvider } from '../src/main/room-entry/provider'

const credentials: Credentials = { cookies: [{ name: 'SESSDATA', value: 'synthetic-session' }, { name: 'bili_jct', value: 'synthetic-csrf' }, { name: 'DedeUserID', value: '123' }], refreshToken: 'synthetic-refresh' }
const account = { id: randomUUID(), uid: '123', name: '测试账号', state: 'valid' as const, updatedAt: 1 }
const input = (sessionId: string = randomUUID(), roomId = '6', text = '普通文字') => ({ roomId, sessionId, requestId: randomUUID(), text })
beforeEach(() => { vi.useFakeTimers(); vi.setSystemTime(new Date(2026, 5, 1, 10, 30)) })
afterEach(() => vi.useRealTimers())

describe('普通文字发送契约', () => {
  it('只允许房间/会话代次/去重ID/正文，不接受账号、URL、Cookie、任意样式', () => {
    const checked = danmakuSendSchema.parse(input(undefined, '6', '  你好  '))
    expect(checked.text).toBe('你好')
    for (const field of ['accountId', 'url', 'cookie', 'color', 'mode']) expect(danmakuSendSchema.safeParse({ ...checked, [field]: 'anything' }).success).toBe(false)
    expect(danmakuSendSchema.safeParse({ ...checked, roomId: 'https://evil.com' }).success).toBe(false)
    expect(danmakuSendSchema.safeParse({ ...checked, sessionId: 'old' }).success).toBe(false)
    expect(danmakuSendSchema.safeParse({ ...checked, requestId: '' }).success).toBe(false)
  })
  it('保守20个Unicode码点，去首尾空白，禁止空白/控制符/换行而不是截断后悄悄发送', () => {
    expect(DANMAKU_SEND_LIMIT).toBe(20)
    expect(danmakuTextProblem('😀'.repeat(20))).toBeUndefined()
    expect(danmakuTextProblem('😀'.repeat(21))).toContain('20')
    expect(danmakuTextProblem(' 你好 ')).toBeUndefined()
    for (const text of ['', '   ', '\t', '你好\n', '字\u0000', '字\u202e', '字\u2066']) expect(danmakuTextProblem(text)).toBeTruthy()
    expect(danmakuSendSchema.safeParse(input(undefined, '6', '字'.repeat(10000))).success).toBe(false)
  })
  it('传输契约不写死20，实际限制由会话提供；不能伪造额度或将错误字段当平台额度', () => {
    expect(danmakuSendSchema.safeParse(input(undefined, '6', '😀'.repeat(40))).success).toBe(true)
    expect(danmakuTextProblem('字'.repeat(40), 40)).toBeUndefined()
    expect(danmakuTextProblem('字'.repeat(41), 40)).toContain('40字')
    for (const maxLength of [undefined, null, 0, -1, 1.5, '40', NaN, Infinity, DANMAKU_SEND_MAX_LIMIT + 1]) expect(resolveDanmakuSendLimit({ maxLength: maxLength as number, source: 'platform' })).toEqual({ maxLength: 20, source: 'fallback' })
    expect(resolveDanmakuSendLimit({ maxLength: 40, source: 'platform' })).toEqual({ maxLength: 40, source: 'platform' })
    expect(resolveDanmakuSendLimit({ maxLength: 40, source: 'fallback' })).toEqual({ maxLength: 20, source: 'fallback' })
    expect(danmakuSendSchema.safeParse({ ...input(), maxLength: 40 }).success).toBe(false)
  })
})

describe('固定白名单单次发送适配器', () => {
  it('只POST官方msg/send，携带同账号Cookie和CSRF，普通白字滚动；不读取浏览器、不跟随重定向', async () => {
    const request = vi.fn(async (_url: string | URL | Request, _init?: RequestInit) => Response.json({ code: 0, message: '', msg: '', data: { arbitrary: 'discard' } }))
    const sender = new BilibiliDanmakuSender(request)
    await expect(sender.send('123456', ' 你好 ', credentials, new AbortController().signal)).resolves.toBeUndefined()
    expect(request).toHaveBeenCalledTimes(1)
    const [url, init] = request.mock.calls[0]
    expect(url).toBe('https://api.live.bilibili.com/msg/send')
    expect(init).toMatchObject({ method: 'POST', redirect: 'error', credentials: 'omit' })
    expect((init?.headers as Record<string, string>).Cookie).toContain('SESSDATA=synthetic-session')
    expect((init?.headers as Record<string, string>).Referer).toBe('https://live.bilibili.com/123456')
    expect(Object.fromEntries(init?.body as URLSearchParams)).toEqual({ roomid: '123456', msg: '你好', rnd: String(Math.floor(Date.now() / 1000)), fontsize: '25', color: '16777215', mode: '1', bubble: '0', room_type: '0', csrf: 'synthetic-csrf', csrf_token: 'synthetic-csrf' })
    expect(init?.signal).toBeInstanceOf(AbortSignal)
  })
  it.each([-101, -111])('登录/CSRF错误%s只返回安全提示，不能把平台原始响应带到界面', async code => {
    const request = vi.fn(async () => Response.json({ code, message: 'synthetic-session private body' }))
    await expect(new BilibiliDanmakuSender(request).send('6', '正文', credentials, new AbortController().signal)).rejects.toBeInstanceOf(SessionExpiredError)
    expect(request).toHaveBeenCalledTimes(1)
  })
  it.each([{ code: 10031 }, { code: 1003212 }, { code: -500 }, { code: -400 }, { code: 0, msg: '被拦截且含私密内容' }, { code: 0, message: '审核失败' }, {}])('拒绝或非空msg不能伪装成功；不透传原始平台文案：%j', async body => {
    const request = vi.fn(async () => Response.json(body))
    const failure = new BilibiliDanmakuSender(request).send('6', '正文', credentials, new AbortController().signal)
    await expect(failure).rejects.toBeInstanceOf(AccountError)
    await expect(failure).rejects.not.toThrow('私密内容')
    expect(request).toHaveBeenCalledTimes(1)
  })
  it('网络中断、超时、HTTP错误和无效JSON不自动重发，取消会话中止同一个请求', async () => {
    for (const response of [() => { throw new Error('unsafe cookie url') }, () => new Response(null, { status: 302 }), () => new Response(null, { status: 500 }), () => new Response('not-json')]) {
      const request = vi.fn(async () => response())
      await expect(new BilibiliDanmakuSender(request).send('6', '正文', credentials, new AbortController().signal)).rejects.toThrow('结果未确认')
      expect(request).toHaveBeenCalledTimes(1)
    }
    let requestSignal!: AbortSignal
    const request = vi.fn(async (_url: string | URL | Request, init?: RequestInit) => new Promise<Response>((_resolve, reject) => {
      requestSignal = init!.signal!; requestSignal.addEventListener('abort', () => reject(new Error('aborted raw secret')), { once: true })
    }))
    const controller = new AbortController()
    const pending = new BilibiliDanmakuSender(request).send('6', '正文', credentials, controller.signal)
    const rejected = expect(pending).rejects.toThrow('结果未确认')
    controller.abort(); await rejected
    expect(requestSignal.aborted).toBe(true); expect(request).toHaveBeenCalledTimes(1)
  })
  it('发送请求12秒超时后返回未确认且只请求一次，不后台重发', async () => {
    const request = vi.fn(async (_url: string | URL | Request, init?: RequestInit) => new Promise<Response>((_resolve, reject) => {
      init!.signal!.addEventListener('abort', () => reject(new Error('timeout')), { once: true })
    }))
    const result = new BilibiliDanmakuSender(request).send('6', '正文', credentials, new AbortController().signal)
    const failed = expect(result).rejects.toThrow('结果未确认')
    // AbortSignal.timeout使用平台原生计时器；显式中止其合成signal验证请求超时契约，不真实等待12秒。
    const signal = request.mock.calls[0][1]!.signal!
    expect(signal).toBeInstanceOf(AbortSignal)
    signal.dispatchEvent(new Event('abort'))
    await failed
    await vi.advanceTimersByTimeAsync(30000)
    expect(request).toHaveBeenCalledTimes(1)
  })
  it('非法正文、已退出会话和缺失登录凭据在发网前拒绝', async () => {
    const request = vi.fn(), sender = new BilibiliDanmakuSender(request), aborted = new AbortController(); aborted.abort()
    await expect(sender.send('6', '正文', credentials, aborted.signal)).rejects.toThrow('未发送')
    await expect(sender.send('6', '  ', credentials, new AbortController().signal)).rejects.toThrow('请输入')
    await expect(sender.send('6', '正文', { cookies: [], refreshToken: '' }, new AbortController().signal)).rejects.toThrow('失效')
    expect(request).not.toHaveBeenCalled()
  })
})
function fixture() {
  let valid = true
  const accounts = { roomIdentity: vi.fn(async () => ({ account, credentials, isCurrent: () => valid })) }
  const send = vi.fn(async (_text: string) => {}), close = vi.fn()
  const provider: RoomEntryProvider = { enter: vi.fn(async () => ({ close, send })) }
  const rooms = new RoomEntryService(accounts, provider)
  return { accounts, provider, rooms, send, close, invalidate: () => { valid = false } }
}

describe('仅进房账号的弹幕额度读取', () => {
  it.each([20, 30, 40])('固定GET真实roomid同账号额度%s，只返回安全长度，不返回其他身份字段', async maxLength => {
    const request = vi.fn(async (_url: string | URL | Request, _init?: RequestInit) => Response.json({ code: 0, data: { property: { danmu: { length: maxLength, uid: 'private' } }, token: 'discard' } }))
    const limit = await new BilibiliDanmakuSender(request).getLimit('123456', credentials, new AbortController().signal)
    expect(limit).toEqual({ maxLength, source: 'platform' })
    const [url, init] = request.mock.calls[0]
    expect(url).toBe('https://api.live.bilibili.com/xlive/web-room/v1/index/getInfoByUser?room_id=123456')
    expect(init).toMatchObject({ method: 'GET', redirect: 'error', credentials: 'omit' })
    expect((init?.headers as Record<string, string>).Cookie).toContain('SESSDATA=synthetic-session')
    expect(request).toHaveBeenCalledTimes(1)
  })
  it.each([{}, { code: 0, data: {} }, { code: 0, data: { property: { danmu: { length: '40' } } } }, { code: 0, data: { property: { danmu: { length: -1 } } } }, { code: -352 }])('无额度/异常返回回退20并标记，而非宣称平台额度：%j', async response => {
    const request = vi.fn(async () => Response.json(response))
    expect(await new BilibiliDanmakuSender(request).getLimit('6', credentials, new AbortController().signal)).toEqual({ maxLength: 20, source: 'fallback' })
    expect(request).toHaveBeenCalledTimes(1)
  })
  it('网络/HTTP/解析失败只回退不重试；账号失效和操作取消不伪装获取成功', async () => {
    for (const response of [() => { throw new Error('raw secret') }, () => new Response(null, { status: 302 }), () => new Response(null, { status: 500 }), () => new Response('not-json')]) {
      const request = vi.fn(async () => response())
      expect(await new BilibiliDanmakuSender(request).getLimit('6', credentials, new AbortController().signal)).toEqual({ maxLength: 20, source: 'fallback' })
      expect(request).toHaveBeenCalledTimes(1)
    }
    const request = vi.fn(async () => Response.json({ code: -101, message: 'raw secret' }))
    await expect(new BilibiliDanmakuSender(request).getLimit('6', credentials, new AbortController().signal)).rejects.toBeInstanceOf(SessionExpiredError)
    const controller = new AbortController(); controller.abort()
    request.mockClear()
    await expect(new BilibiliDanmakuSender(request).getLimit('6', credentials, controller.signal)).rejects.toThrow('已结束')
    expect(request).not.toHaveBeenCalled()
    const late = new AbortController()
    request.mockImplementationOnce(async () => { late.abort(); return Response.json({ code: 0, data: { property: { danmu: { length: 40 } } } }) })
    await expect(new BilibiliDanmakuSender(request).getLimit('6', credentials, late.signal)).rejects.toThrow('已结束')
  })
})
describe('主进程会话绑定与发送防重复', () => {
  it('必须显式进入对应房间，绑当前session而不是默认账号；发送不额外进房或重连、不调用播放', async () => {
    const f = fixture()
    try {
      await expect(f.rooms.send(input())).rejects.toThrow('先以有效账号')
      const status = await f.rooms.enter('6', account.id)
      const request = input(status.sessionId)
      await expect(f.rooms.send(request)).resolves.toBeNull()
      expect(f.send).toHaveBeenCalledExactlyOnceWith('普通文字')
      expect(f.provider.enter).toHaveBeenCalledTimes(1); expect(f.accounts.roomIdentity).toHaveBeenCalledTimes(1)
      await expect(f.rooms.send({ ...input(status.sessionId), roomId: '7' })).rejects.toThrow('先以有效账号')
      await expect(f.rooms.send(input(randomUUID()))).rejects.toThrow('先以有效账号')
      expect(f.send).toHaveBeenCalledTimes(1)
      f.rooms.leave('6')
      await f.rooms.enter('6', account.id)
      await expect(f.rooms.send(request)).rejects.toThrow('先以有效账号')
    } finally { f.rooms.dispose() }
  })
  it('相同requestId并发/重复调用只发一次，不同正文复用ID拒绝；不同ID忙时/冷却时不发', async () => {
    const f = fixture()
    try {
      const status = await f.rooms.enter('6', account.id), request = input(status.sessionId)
      let finish!: () => void
      f.send.mockImplementationOnce(() => new Promise(resolve => { finish = resolve }))
      const first = f.rooms.send(request), duplicate = f.rooms.send(request)
      await Promise.resolve()
      expect(f.send).toHaveBeenCalledTimes(1)
      await expect(f.rooms.send({ ...request, text: '另一条' })).rejects.toThrow('已使用')
      await expect(f.rooms.send(input(status.sessionId))).rejects.toThrow('勿重复')
      finish(); await Promise.all([first, duplicate])
      await f.rooms.send(request); expect(f.send).toHaveBeenCalledTimes(1)
      await expect(f.rooms.send(input(status.sessionId))).rejects.toThrow('稍后')
      vi.advanceTimersByTime(1500)
      await f.rooms.send(input(status.sessionId, '6', '第二条'))
      expect(f.send).toHaveBeenCalledTimes(2)
    } finally { f.rooms.dispose() }
  })
  it('失败/超时相同ID永不自动重试，手动新ID可再尝试；失效关闭该房间，其他错误不退出', async () => {
    const f = fixture()
    try {
      const status = await f.rooms.enter('6', account.id), request = input(status.sessionId)
      f.send.mockRejectedValueOnce(new Error('raw synthetic-session'))
      await expect(f.rooms.send(request)).rejects.toThrow('结果未确认')
      vi.advanceTimersByTime(3000)
      await expect(f.rooms.send(request)).rejects.toThrow('结果未确认')
      expect(f.send).toHaveBeenCalledTimes(1)
      expect(f.rooms.list()[0].phase).toBe('entered')
      f.send.mockRejectedValueOnce(new SessionExpiredError('账号已失效'))
      await expect(f.rooms.send(input(status.sessionId))).rejects.toThrow('账号已失效')
      expect(f.rooms.list()).toEqual([])
      expect(f.close).toHaveBeenCalledTimes(1)
    } finally { f.rooms.dispose() }
  })
  it('进房中不发；账号失效/移除/退房后立即拒绝，会话在排队微任务中结束也不发送', async () => {
    const f = fixture()
    try {
      const entering = f.rooms.enter('6', account.id)
      await expect(f.rooms.send(input(f.rooms.list()[0].sessionId))).rejects.toThrow('先以有效账号')
      const status = await entering
      const pending = f.rooms.send(input(status.sessionId))
      f.rooms.leave('6')
      await expect(pending).rejects.toThrow('未发送')
      expect(f.send).not.toHaveBeenCalled()
      const current = await f.rooms.enter('6', account.id)
      f.invalidate()
      await expect(f.rooms.send(input(current.sessionId))).rejects.toThrow('先以有效账号')
      expect(f.send).not.toHaveBeenCalled()
    } finally { f.rooms.dispose() }
  })
  it('主进程采用自己的会话额度，不信renderer；不同房间账号额度独立且退房重入重新读取', async () => {
    const f = fixture()
    try {
      vi.mocked(f.provider.enter).mockResolvedValueOnce({ close: f.close, send: f.send, danmakuLimit: { maxLength: 40, source: 'platform' } })
      const first = await f.rooms.enter('6', account.id)
      expect(first.danmakuLimit).toEqual({ maxLength: 40, source: 'platform' })
      await f.rooms.send(input(first.sessionId, '6', '字'.repeat(40)))
      expect(f.send).toHaveBeenCalledExactlyOnceWith('字'.repeat(40))
      await expect(f.rooms.send(input(first.sessionId, '6', '字'.repeat(41)))).rejects.toThrow('40字')
      const other = await f.rooms.enter('7', account.id)
      expect(other.danmakuLimit).toEqual({ maxLength: 20, source: 'fallback' })
      await expect(f.rooms.send(input(other.sessionId, '7', '字'.repeat(21)))).rejects.toThrow('20字')
      f.rooms.leave('6')
      const next = await f.rooms.enter('6', account.id)
      expect(next.danmakuLimit).toEqual({ maxLength: 20, source: 'fallback' })
      await expect(f.rooms.send(input(next.sessionId, '6', '字'.repeat(30)))).rejects.toThrow('20字')
      expect(f.send).toHaveBeenCalledTimes(1)
    } finally { f.rooms.dispose() }
  })
})
