import { afterEach, describe, expect, it, vi } from 'vitest'
import { LiveService } from '../src/main/bilibili'
const sample = { live_status: 1, room_id: 6, playurl_info: { playurl: { stream: [{ protocol_name: 'http_stream', format: [{ format_name: 'flv', codec: [{ codec_name: 'avc', current_qn: 250, base_url: '/live.flv', url_info: [{ host: 'https://a.bilivideo.com', extra: '?sign=test' }] }] }] }] } } }
afterEach(() => vi.unstubAllGlobals())
describe('主进程受限取流', () => {
  it('只请求公开信息与媒体，不携带 Cookie，暂停中止上游读取', async () => {
    let mediaAborted = false
    const seen: string[] = []
    vi.stubGlobal('fetch', vi.fn(async (url: URL | string, init: RequestInit) => {
      seen.push(String(url))
      expect(init.credentials).toBe('omit')
      expect(new Headers(init.headers).has('Cookie')).toBe(false)
      if (String(url).includes('getRoomPlayInfo')) return Response.json({ code: 0, data: sample })
      if (String(url).includes('get_info')) return Response.json({ code: 0, data: { title: '测试标题', uid: 1 } })
      if (String(url).includes('Master/info')) return Response.json({ code: 0, data: { info: { uname: '测试主播' } } })
      init.signal?.addEventListener('abort', () => { mediaAborted = true })
      return new Response(new ReadableStream({ start(controller) { controller.enqueue(new Uint8Array([70, 76, 86])) } }))
    }))
    const service = new LiveService()
    const resolved = await service.resolve('6', 'preview')
    expect(resolved.url).toMatch(/^bili-media:\/\/stream\//)
    expect(resolved.url).not.toContain('sign=')
    expect(resolved.anchor).toBe('测试主播')
    const response = await service.handle(new Request(resolved.url))
    expect(response.status).toBe(200)
    expect(Array.from((await response.body!.getReader().read()).value!)).toEqual([70, 76, 86])
    service.release(resolved.token)
    expect(mediaAborted).toBe(true)
    expect((await service.handle(new Request(resolved.url))).status).toBe(404)
    expect(seen).toHaveLength(4)
    expect(seen.every(url => !/roomEntry|Danmu|heartbeat|wss:/.test(url))).toBe(true)
    service.dispose()
  })
  it('拒绝 CDN 重定向至本地网络，绝不向目标发起请求', async () => {
    const seen: string[] = []
    vi.stubGlobal('fetch', vi.fn(async (url: URL | string) => {
      seen.push(String(url))
      if (String(url).includes('getRoomPlayInfo')) return Response.json({ code: 0, data: sample })
      if (String(url).includes('get_info')) return Response.json({ code: 0, data: {} })
      if (String(url).includes('Master/info')) return Response.json({ code: 0, data: {} })
      return new Response(null, { status: 302, headers: { Location: 'http://127.0.0.1/private' } })
    }))
    const service = new LiveService()
    const stream = await service.resolve('6', 'high')
    expect((await service.handle(new Request(stream.url))).status).toBe(502)
    expect(seen.some(url => url.includes('127.0.0.1'))).toBe(false)
    service.dispose()
  })
  it('单档房间只返回原画选项，不从总描述表伪造低档位', async () => {
    const requested: string[] = []
    const original = structuredClone(sample)
    original.playurl_info.playurl.stream[0].format[0].codec[0].current_qn = 10000
    Object.assign(original.playurl_info.playurl, { g_qn_desc: [{ qn: 80, desc: '流畅' }, { qn: 10000, desc: '原画' }] })
    vi.stubGlobal('fetch', vi.fn(async (value: URL | string) => {
      const url = new URL(value)
      if (url.pathname.includes('getRoomPlayInfo')) {
        requested.push(url.searchParams.get('qn')!)
        expect(url.searchParams.get('special_scenario')).toBe('2')
        return Response.json({ code: 0, data: original })
      }
      return Response.json({ code: 0, data: {} })
    }))
    const service = new LiveService()
    try {
      const low = await service.resolve('6', 'preview'), high = await service.resolve('6', 'high')
      expect(requested).toEqual(['80', '10000'])
      expect(low).toMatchObject({ quality: '原画', currentQn: 10000, availableQualities: [{ qn: 10000, label: '原画' }] })
      expect(high).toMatchObject({ quality: '原画', currentQn: 10000, availableQualities: [{ qn: 10000, label: '原画' }] })
    } finally { service.dispose() }
  })
  it('最低档策略从实际列表选流，显式档位按数字请求，平台回退时返回真实档位', async () => {
    const requested: string[] = []
    vi.stubGlobal('fetch', vi.fn(async (value: URL | string) => {
      const url = new URL(value)
      if (!url.pathname.includes('getRoomPlayInfo')) return Response.json({ code: 0, data: {} })
      const qn = url.searchParams.get('qn')!
      requested.push(qn)
      const data = structuredClone(sample)
      const current = qn === '150' ? 150 : qn === '250' ? 250 : 10000
      Object.assign(data.playurl_info.playurl.stream[0].format[0].codec[0], { current_qn: current, accept_qn: [150, 250, 10000] })
      Object.assign(data.playurl_info.playurl, { g_qn_desc: [{ qn: 80, desc: '流畅' }, { qn: 150, desc: '高清' }, { qn: 250, desc: '超清' }, { qn: 10000, desc: '原画' }] })
      return Response.json({ code: 0, data })
    }))
    const service = new LiveService()
    try {
      const lowest = await service.resolve('6', 'preview')
      expect(requested).toEqual(['80', '150'])
      expect(lowest).toMatchObject({ currentQn: 150, quality: '高清', availableQualities: [{ qn: 150, label: '高清' }, { qn: 250, label: '超清' }, { qn: 10000, label: '原画' }] })
      const selected = await service.resolve('6', 250)
      expect(requested).toEqual(['80', '150', '250'])
      expect(selected).toMatchObject({ currentQn: 250, quality: '超清' })
      const fallback = await service.resolve('6', 80)
      expect(fallback).toMatchObject({ currentQn: 10000, quality: '原画' })
      expect(requested).toEqual(['80', '150', '250', '80'])
    } finally { service.dispose() }
  })
})
