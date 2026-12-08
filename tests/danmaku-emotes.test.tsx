import { afterEach, describe, expect, it, vi } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import { mkdtemp, rm, readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { readDanmakuPackets } from '../src/main/danmaku/protocol'
import { roomPacket } from '../src/main/room-entry/protocol'
import { emoteImageSource, normalizeEmoteUrl, splitDanmakuEmotes, type DanmakuEmote } from '../src/shared/danmaku-emote'
import { renderDanmakuBody } from '../src/renderer/src/DanmakuBody'
import { scheduleDanmaku } from '../src/shared/danmaku-layout'
import { FileDanmakuHistoryStore } from '../src/main/danmaku/history-store'
import { DanmakuHistoryCache } from '../src/main/danmaku/history'
import { EmoteImageService } from '../src/main/danmaku/emote-images'

const url = 'https://i0.hdslb.com/bfs/emote/0123456789abcdef0123456789abcdef.png'
const emote: DanmakuEmote = { text: '[dog]', url, width: 64, height: 64 }
function packet(text: string, pure?: unknown, extra?: unknown) {
  const metadata: unknown[] = [0, 1, 25, 16777215]
  metadata[13] = pure; metadata[15] = { extra }
  return roomPacket(5, JSON.stringify({ cmd: 'DANMU_MSG', info: [metadata, text, [123, '平台昵称']] }))
}
const message = (text: string, emotes?: DanmakuEmote[]) => ({ id: 1, text, color: '#ffffff', receivedAt: Date.now(), ...(emotes ? { emotes } : {}) })
afterEach(() => vi.restoreAllMocks())

describe('弹幕表情识别与资源边界', () => {
  it('兼容纯文字/Emoji、内嵌映射与纯图片，不输出原始元信息或用户身份', () => {
    expect(readDanmakuPackets(packet('你好😀')).messages[0]).toEqual({ text: '你好😀', color: '#ffffff', username: '平台昵称' })
    const inline = readDanmakuPackets(packet('你好[dog][dog]', null, JSON.stringify({ emots: { '[dog]': { url, width: 64, height: 64, emoticon_unique: 'discard' }, '[unused]': { url } }, uid: 123, token: 'discard-secret' }))).messages[0]
    expect(inline.emotes).toEqual([emote])
    expect(JSON.stringify(inline)).not.toMatch(/discard|token|uid|emoticon_unique/)
    const pure = readDanmakuPackets(packet('谢谢', { url, width: 128, height: 64, emoticon_unique: 'private' })).messages[0]
    expect(pure.emotes).toEqual([{ text: '谢谢', url, width: 128, height: 64, whole: true }])
    const decoded = readDanmakuPackets(packet('你好[dog]', null, { emots: { '[dog]': { url } } })).messages[0]
    expect(decoded.emotes).toEqual([emote])
  })
  it('公开协议[热]样例的40位资源哈希和字符串JSON元信息可识别', () => {
    // 来源：https://sessionhu.github.io/bilibili-API-collect/docs/live/message_stream.html
    const image = { count: 1, descript: '[热]', emoji: '[热]', emoticon_id: 278, emoticon_unique: 'emoji_278',
      height: 20, width: 20, url: 'http://i0.hdslb.com/bfs/live/6df760280b17a6cbac8c1874d357298f982ba4cf.png' }
    const result = readDanmakuPackets(packet('白花300块[热]', '{}', JSON.stringify({ content: '白花300块[热]', emots: { '[热]': image } }))).messages[0]
    expect(result.emotes).toEqual([{ text: '[热]', width: 20, height: 20, url: image.url.replace('http:', 'https:') }])
    expect(readDanmakuPackets(packet('[热]', JSON.stringify(image))).messages[0].emotes?.[0]).toMatchObject({ text: '[热]', whole: true })
  })
  it('无效/超大extra及非文本token不影响正文，缺少映射不擅自替换；最多保留8个有用资源', () => {
    for (const extra of ['bad-json', 'x'.repeat(32769), { emots: [] }, { emots: { dog: { url }, '[dog]': { url: 'https://evil.com/a.png' } } }]) {
      expect(readDanmakuPackets(packet('[dog]', null, extra)).messages[0]).not.toHaveProperty('emotes')
    }
    const tokens = Array.from({ length: 10 }, (_, index) => `[e${index}]`)
    expect(readDanmakuPackets(packet(tokens.join(''), null, { emots: Object.fromEntries(tokens.map(token => [token, { url }])) })).messages[0].emotes).toHaveLength(8)
    expect(splitDanmakuEmotes({ text: '未知[dog]' })).toEqual([{ text: '未知[dog]' }])
  })
  it('只允许固定CDN的哈希位图路径，不允许签名参数、外部地址、SVG/脚本或用户信息', () => {
    expect(normalizeEmoteUrl(url.replace('https:', 'http:'))).toBe(url)
    expect(normalizeEmoteUrl(url.replace('https:', ''))).toBe(url)
    expect(emoteImageSource(url)).toBe('bili-emote://image/i0.hdslb.com/bfs/emote/0123456789abcdef0123456789abcdef.png')
    for (const bad of [url + '?token=secret', url + '#x', url.replace('.png', '.svg'), url.replace('i0.hdslb.com', 'evil.com'), url.replace('bfs/emote', 'bfs/face'), url.replace('i0.hdslb.com', 'i0.hdslb.com.evil.com'), url.replace('i0.hdslb.com', 'user:password@i0.hdslb.com'), 'data:image/png;base64,xx', 'file:///a.png', 'https://127.0.0.1/image.png']) {
      expect(normalizeEmoteUrl(bad)).toBeUndefined(); expect(emoteImageSource(bad)).toBeUndefined()
    }
  })
  it('相同token可重复替换，最长匹配，坏历史元数据回退原文字，纯图片不丢alt文本', () => {
    expect(splitDanmakuEmotes({ text: 'a[dog]b[dog]😀', emotes: [emote] }).map(part => part.emote ? 'image' : part.text)).toEqual(['a', 'image', 'b', 'image', '😀'])
    expect(splitDanmakuEmotes({ text: '谢谢', emotes: [{ ...emote, text: '谢谢', whole: true }] })).toHaveLength(1)
    expect(splitDanmakuEmotes({ text: '[dog]', emotes: [{ ...emote, url: 'https://evil.com/a' }] })).toEqual([{ text: '[dog]' }])
    const markup = renderToStaticMarkup(<span>{renderDanmakuBody({ text: '你好[dog]😀', color: '#ffffff', emotes: [emote] })}</span>)
    expect(markup).toContain('bili-emote://image/')
    expect(markup).toContain('alt="[dog]"')
    expect(markup).toContain('referrerPolicy="no-referrer"')
    expect(markup).not.toContain('src="https:')
    const escaped = renderToStaticMarkup(<span>{renderDanmakuBody({ text: '<script>x</script>', color: '#fff' })}</span>)
    expect(escaped).toContain('&lt;script&gt;')
  })
  it('滚动轨道按图片尺寸和文字回退预留宽度，单条图片不撑高或挤到后续轨道', () => {
    const now = Date.now(), wide = { ...emote, width: 1000, height: 1 }
    const flight = scheduleDanmaku([message('[dog]', [wide])], [0], 400, now, () => 5)[0]
    expect(flight.width).toBe(76) // 最大3:1 * 22.5px + 8px间隔。
    const fallback = scheduleDanmaku([message('[dog]', [emote])], [0], 400, now, () => 100)[0]
    expect(fallback.width).toBe(108)
  })
})

describe('表情历史兼容与无凭据图片代理', () => {
  it('新表情信息写盘重开可恢复，旧文字照常；损坏表情字段降级不丢正文或覆盖其他内容', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'peek-emote-'))
    try {
      const store = new FileDanmakuHistoryStore(directory), cache = new DanmakuHistoryCache(Date.now, store)
      await cache.prepare('6')
      cache.append(cache.open('6'), [message('文字'), message('[dog]', [emote])])
      cache.close(); await cache.flush()
      const loaded = await new FileDanmakuHistoryStore(directory).load('6')
      expect(loaded!.messages[0]).not.toHaveProperty('emotes')
      expect(loaded!.messages[1].emotes).toEqual([emote])
      await store.save({ ...loaded!, messages: [{ ...loaded!.messages[0], emotes: [{ ...emote, url: 'https://evil.com/a.png' }] }, loaded!.messages[1]] })
      const restored = await store.load('6')
      expect(restored!.messages.map(item => item.text)).toEqual(['文字', '[dog]'])
      expect(restored!.messages[0]).not.toHaveProperty('emotes', expect.anything())
      expect(restored!.messages[1].emotes).toEqual([emote])
      expect(await readFile(join(directory, '6.json'), 'utf8')).not.toContain('evil.com')
    } finally { await rm(directory, { recursive: true, force: true }) }
  })
  it('固定匿名资源请求与重复缓存，不发送Cookie、凭据、重定向或原始错误；受限协议不开放任意网络', async () => {
    const png = Buffer.from('89504e470d0a1a0a', 'hex')
    const request = vi.fn(async (_url: string | URL | Request, _init?: RequestInit) => new Response(png, { headers: { 'Content-Type': 'text/html', 'Set-Cookie': 'discard-secret' } }))
    const service = new EmoteImageService(request), source = emoteImageSource(url)!
    try {
      const responses = await Promise.all([service.handle(new Request(source)), service.handle(new Request(source))])
      for (const response of responses) {
        expect(response.status).toBe(200); expect(response.headers.get('Content-Type')).toBe('image/png')
        expect(response.headers.get('Set-Cookie')).toBeNull()
        expect(response.headers.get('X-Content-Type-Options')).toBe('nosniff')
      }
      expect(request).toHaveBeenCalledTimes(1)
      expect(request.mock.calls[0][0]).toBe(url)
      expect(request.mock.calls[0][1]).toMatchObject({ method: 'GET', redirect: 'error', credentials: 'omit' })
      expect(request.mock.calls[0][1]?.headers).not.toHaveProperty('Cookie')
      await service.handle(new Request(source)); expect(request).toHaveBeenCalledTimes(1)
      for (const bad of ['bili-emote://image/127.0.0.1/a.png', source + '?Cookie=secret', source.replace('image/', 'other/'), source.replace('.png', '.svg')]) expect((await service.handle(new Request(bad))).status).toBe(403)
      expect((await service.handle(new Request(source, { method: 'POST' }))).status).toBe(405)
      expect(request).toHaveBeenCalledTimes(1)
    } finally { service.dispose() }
  })
  it('HTML/SVG伪装、过大响应、风控/网络错误均失败回退且短期不反复下载；退出取消请求', async () => {
    for (const response of [() => new Response('<svg>script</svg>', { headers: { 'Content-Type': 'image/png' } }), () => new Response(new Uint8Array(1024 * 1024 + 1)), () => new Response(null, { status: 302 }), () => { throw new Error('raw secret') }]) {
      const request = vi.fn(async () => response()), service = new EmoteImageService(request)
      expect((await service.handle(new Request(emoteImageSource(url)!))).status).toBe(404)
      expect((await service.handle(new Request(emoteImageSource(url)!))).status).toBe(404)
      expect(request).toHaveBeenCalledTimes(1)
      service.dispose()
    }
    let signal!: AbortSignal
    const request = vi.fn(async (_url: string | URL | Request, options?: RequestInit) => new Promise<Response>((_resolve, reject) => {
      signal = options!.signal!; signal.addEventListener('abort', () => reject(new Error('cancelled')))
    }))
    const service = new EmoteImageService(request)
    const response = service.handle(new Request(emoteImageSource(url)!))
    service.dispose()
    expect(signal.aborted).toBe(true)
    expect((await response).status).toBe(404)
  })
})
