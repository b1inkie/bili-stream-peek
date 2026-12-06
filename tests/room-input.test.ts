import { afterEach, describe, expect, it, vi } from 'vitest'
import { parseRoomInput } from '../src/shared/room-input'
import { LiveService } from '../src/main/bilibili'

const uid = '3747565025627519'
afterEach(() => vi.unstubAllGlobals())
describe('直播添加输入', () => {
  it('区分纯数字类型，UID 全程保留字符串精度', () => {
    expect(parseRoomInput({ value: '6', kind: 'room' })).toEqual({ kind: 'room', id: '6' })
    expect(parseRoomInput({ value: uid, kind: 'uid' })).toEqual({ kind: 'uid', id: uid })
    expect(parseRoomInput({ value: 'uid:9007199254740993', kind: 'uid' })).toEqual({ kind: 'uid', id: '9007199254740993' })
    expect(() => parseRoomInput({ value: uid, kind: 'room' })).toThrow()
  })
  it('直播间模式解析ID及官方直播间分享链接，忽略查询参数与片段', () => {
    for (const value of ['6', ' 6 ', 'https://live.bilibili.com/6', 'https://live.bilibili.com/6/?broadcast_type=0&spm_id_from=333.1387.0.0#room', 'http://live.bilibili.com/6', 'live.bilibili.com/6', '//live.bilibili.com/6', 'https://live.bilibili.com/h5/6', 'https://live.bilibili.com/h5/6/?from=share', 'LIVE.BILIBILI.COM/6']) {
      expect(parseRoomInput({ value, kind: 'room' })).toEqual({ kind: 'room', id: '6' })
    }
  })
  it('用户空间模式解析 UID 和空间链接，不转成可能丢失精度的数值', () => {
    for (const value of [uid, `https://space.bilibili.com/${uid}`, `https://space.bilibili.com/${uid}/?spm_id_from=333#live`, `space.bilibili.com/${uid}`, `//space.bilibili.com/${uid}`]) expect(parseRoomInput({ value, kind: 'uid' })).toEqual({ kind: 'uid', id: uid })
  })
  it('两种类型分开，贴错链接或 UID 前缀时提示切换，而非猜测', () => {
    expect(() => parseRoomInput({ value: `https://space.bilibili.com/${uid}`, kind: 'room' })).toThrow('这是用户空间链接，请切换为“用户空间”')
    expect(() => parseRoomInput({ value: 'https://live.bilibili.com/6', kind: 'uid' })).toThrow('这是直播间链接，请切换为“直播间”')
    expect(() => parseRoomInput({ value: `uid:${uid}`, kind: 'room' })).toThrow('这是用户 UID，请切换为“用户空间”')
  })
  it('拒绝伪域名、凭据、任意地址、无效 ID 和路径', () => {
    for (const value of ['https://space.bilibili.com.evil.com/6', 'https://evil.com/6', 'https://user@space.bilibili.com/6', 'https://space.bilibili.com:8080/6', 'https://space.bilibili.com/6/video', 'https://space.bilibili.com/0', 'file:///6', '0', '-1', '1'.repeat(20)]) expect(() => parseRoomInput({ value, kind: 'uid' })).toThrow()
  })
  it('直播间链接拒绝伪域名、凭据、非网页协议、短链及非房间路径', () => {
    for (const value of ['https://live.bilibili.com.evil.com/6', 'https://evil.com/6', 'https://live.bilibili.com@evil.com/6', 'https://user@live.bilibili.com/6', 'https://live.bilibili.com:8080/6', 'https://b23.tv/abc', 'https://live.bilibili.com/', 'https://live.bilibili.com/blackboard/live-room-player.html?cid=6', 'https://live.bilibili.com/6/extra', 'https://live.bilibili.com/0', 'https://live.bilibili.com/1234567890123', 'https://live.bilibili.com/6 7', 'https://live.bilibili.com/\\6', 'file://live.bilibili.com/6', 'javascript:alert(1)', '../6', 'https://live.bilibili.com/?room_id=6']) {
      expect(() => parseRoomInput({ value, kind: 'room' })).toThrow('请输入有效的直播间 ID 或直播间链接')
    }
  })
})
describe('UID 公开查询', () => {
  it('只调用公开信息接口查询 UID 与名称，不取流、不进房', async () => {
    const request = vi.fn(async (url: URL | string, init: RequestInit) => {
      expect(['api.live.bilibili.com']).toContain(new URL(url).hostname)
      if (new URL(url).pathname === '/room/v1/Room/get_info') {
        expect(new URL(url).searchParams.get('room_id')).toBe('1967221989')
        return Response.json({ code: 0, data: { title: '新V 少女势', live_status: 0 } })
      }
      expect(new URL(url).pathname).toBe('/live_user/v1/Master/info')
      expect(new URL(url).searchParams.get('uid')).toBe(uid)
      expect(init.credentials).toBe('omit')
      expect(new Headers(init.headers).has('Cookie')).toBe(false)
      return Response.json({ code: 0, data: { room_id: 1967221989, info: { uname: '一只淡ta' } } })
    })
    vi.stubGlobal('fetch', request)
    const service = new LiveService()
    expect(await service.lookup({ value: `https://space.bilibili.com/${uid}`, kind: 'uid' })).toEqual({ roomId: '1967221989', uid, anchor: '一只淡ta', title: '新V 少女势', liveState: 'offline' })
    expect(request).toHaveBeenCalledTimes(2)
    service.dispose()
  })
  it('普通房间号查询名称，未开播也可获取；元数据失败不阻止添加', async () => {
    const request = vi.fn(async (url: URL | string) => {
      if (new URL(url).pathname === '/room/v1/Room/get_info') return Response.json({ code: 0, data: { title: '休息中', uid: 1, live_status: 0 } })
      return Response.json({ code: 0, data: { info: { uname: '主播' } } })
    })
    vi.stubGlobal('fetch', request)
    expect(await new LiveService().lookup({ value: '6', kind: 'room' })).toEqual({ roomId: '6', title: '休息中', anchor: '主播', liveState: 'offline' })
    expect(request).toHaveBeenCalledTimes(2)
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('offline')))
    expect(await new LiveService().lookup({ value: '6', kind: 'room' })).toEqual({ roomId: '6' })
  })
  it('直播间 URL 仅提取 ID 后查询限定公开 API，绝不请求输入的网页', async () => {
    const request = vi.fn(async (value: URL | string, init: RequestInit) => {
      const url = new URL(value)
      expect(url.hostname).toBe('api.live.bilibili.com')
      expect(init.credentials).toBe('omit')
      expect(new Headers(init.headers).has('Cookie')).toBe(false)
      if (url.pathname === '/room/v1/Room/get_info') {
        expect(url.searchParams.get('room_id')).toBe('1993201696')
        return Response.json({ code: 0, data: { title: '直播标题', uid: 1, live_status: 1 } })
      }
      expect(url.pathname).toBe('/live_user/v1/Master/info')
      return Response.json({ code: 0, data: { info: { uname: '小茂LLL' } } })
    })
    vi.stubGlobal('fetch', request)
    const service = new LiveService()
    try {
      expect(await service.lookup({ value: 'https://live.bilibili.com/1993201696?spm_id_from=333', kind: 'room' })).toEqual({ roomId: '1993201696', title: '直播标题', anchor: '小茂LLL', liveState: 'live' })
      expect(request).toHaveBeenCalledTimes(2)
    } finally { service.dispose() }
  })
  it('主进程拒绝混用类型与任意网址，不发起任何请求', async () => {
    const request = vi.fn(); vi.stubGlobal('fetch', request)
    const service = new LiveService()
    try {
      await expect(service.lookup({ value: `https://space.bilibili.com/${uid}`, kind: 'room' })).rejects.toThrow('请切换为“用户空间”')
      await expect(service.lookup({ value: 'https://live.bilibili.com/6', kind: 'uid' })).rejects.toThrow('请切换为“直播间”')
      await expect(service.lookup({ value: 'https://evil.com/6', kind: 'room' })).rejects.toThrow()
      expect(request).not.toHaveBeenCalled()
    } finally { service.dispose() }
  })
  it('未开通、平台错误和无效响应均明确失败，不回退到网页', async () => {
    for (const response of [{ code: 0, data: { room_id: 0 } }, { code: 0, data: { room_id: 'bad' } }, { code: 0, data: { room_id: Number.MAX_SAFE_INTEGER + 1 } }, { code: -400, data: null }]) {
      const request = vi.fn(async () => Response.json(response)); vi.stubGlobal('fetch', request)
      await expect(new LiveService().lookup({ value: uid, kind: 'uid' })).rejects.toThrow()
      expect(request).toHaveBeenCalledTimes(1)
    }
  })
})
