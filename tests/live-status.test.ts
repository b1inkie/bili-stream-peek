import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { parseLiveState, sidebarStatus, sidebarStatusLabel } from '../src/shared/live-status'
import { newTile } from '../src/shared/layout'
import { useBoard } from '../src/renderer/src/store'
import { queryRoomStatuses, refreshRoomStatuses } from '../src/renderer/src/room-status'
import { chooseStream, LiveService, RoomPlaybackError } from '../src/main/bilibili'

const rooms = ['6', '7', '8', '9'].map((id, index) => newTile(id, index, 1000))
function reset() {
  useBoard.setState({ rooms: [], paused: {}, playback: {}, liveStatuses: {}, checkingStatus: {}, loaded: false, controlsOnFocus: true })
}
beforeEach(reset)
afterEach(() => { reset(); vi.unstubAllGlobals() })

describe('开播与播放分离', () => {
  it('只将平台明确的状态映射成未开播/已开播，未知不伪装下播', () => {
    expect(parseLiveState(0)).toBe('offline')
    expect(parseLiveState(2)).toBe('offline')
    expect(parseLiveState(1)).toBe('live')
    for (const value of [undefined, null, '1', -1, 3]) expect(parseLiveState(value)).toBe('unknown')
    expect(sidebarStatus('offline', 'error', false)).toBe('offline')
    expect(sidebarStatus('live', 'paused', true)).toBe('live')
    expect(sidebarStatus('live', 'error', false)).toBe('live')
    expect(sidebarStatus('live', 'loading', false)).toBe('live')
    expect(sidebarStatus('offline', 'playing', false)).toBe('playing')
    expect(sidebarStatus('live', 'playing', true)).toBe('live')
    expect(sidebarStatus(undefined, 'error', false)).toBe('unknown')
    expect(sidebarStatusLabel.playing).toBe('Peek · 外部预览')
  })
  it('结构化播放错误区分下播和已开播但受限，不依赖错误文案推测', () => {
    for (const [data, state] of [[{ live_status: 0 }, 'offline'], [{ live_status: 2 }, 'offline'], [{ live_status: 1, encrypted: true }, 'live'], [{ live_status: 1 }, 'live']] as const) {
      try { chooseStream(data); throw new Error('应失败') }
      catch (error) {
        expect(error).toBeInstanceOf(RoomPlaybackError)
        expect((error as RoomPlaybackError).liveState).toBe(state)
      }
    }
  })
})

describe('刷新未正常播放的房间开播状态，不自动播放', () => {
  beforeEach(() => useBoard.setState({
    rooms, paused: { '6': true, '7': false, '8': false, '9': true },
    playback: { '6': { phase: 'paused' }, '7': { phase: 'error', error: '主播暂未开播' }, '8': { phase: 'playing' }, '9': { phase: 'paused' } },
    liveStatuses: { '6': { state: 'offline', checkedAt: 1 }, '7': { state: 'offline', checkedAt: 1 }, '8': { state: 'live', checkedAt: 1 }, '9': { state: 'live', checkedAt: 1 } }, loaded: true
  }))
  it('同时查询红叉和蓝点房间，不改变暂停、播放错误、布局或媒体请求，重复刷新仍能检查蓝点', async () => {
    const before = useBoard.getState()
    const query = vi.fn(async (_id: string) => ({ ok: true as const, data: { state: 'live' as const, checkedAt: Date.now() } }))
    const result = await refreshRoomStatuses(query)
    expect(query.mock.calls.map(call => call[0])).toEqual(['6', '7', '9'])
    expect(result).toEqual({ checked: 3, started: 2, failed: 0 })
    const after = useBoard.getState()
    expect(after.rooms).toBe(before.rooms)
    expect(after.paused).toBe(before.paused)
    expect(after.playback).toBe(before.playback)
    expect(after.liveStatuses['6'].state).toBe('live')
    expect(after.liveStatuses['7'].state).toBe('live')
    expect(sidebarStatus(after.liveStatuses['7'].state, after.playback['7'].phase, false)).toBe('live')
    expect(after.checkingStatus).toEqual({})
    query.mockClear()
    expect(await refreshRoomStatuses(query)).toEqual({ checked: 3, started: 0, failed: 0 })
    expect(query.mock.calls.map(call => call[0])).toEqual(['6', '7', '9'])
  })
  it('查询失败保留红叉和蓝点旧状态，真正播放中的房间不查询', async () => {
    const query = vi.fn(async (id: string) => {
      if (id === '6') return { ok: false as const, error: '403' }
      throw new Error('offline')
    })
    expect(await refreshRoomStatuses(query)).toEqual({ checked: 0, started: 0, failed: 3 })
    expect(query.mock.calls.map(call => call[0])).toEqual(['6', '7', '9'])
    expect(useBoard.getState().liveStatuses['6'].state).toBe('offline')
    expect(useBoard.getState().liveStatuses['7'].state).toBe('offline')
    expect(useBoard.getState().liveStatuses['9'].state).toBe('live')
    expect(useBoard.getState().checkingStatus).toEqual({})
  })
  it('蓝点房间已经停播时刷新变为红叉，包括收起的房间；不改变暂停/声音/播放器', async () => {
    useBoard.setState({ rooms: rooms.map(room => room.id === '9' ? { ...room, cardClosed: true, muted: false, volume: 0.6 } : room) })
    const before = useBoard.getState()
    const query = vi.fn(async (_id: string) => ({ ok: true as const, data: { state: 'offline' as const, checkedAt: Date.now() } }))
    expect(sidebarStatus(before.liveStatuses['9'].state, before.playback['9'].phase, before.paused['9'])).toBe('live')
    expect(await refreshRoomStatuses(query)).toEqual({ checked: 3, started: 0, failed: 0 })
    const after = useBoard.getState()
    expect(after.liveStatuses['9'].state).toBe('offline')
    expect(sidebarStatus(after.liveStatuses['9'].state, after.playback['9'].phase, after.paused['9'])).toBe('offline')
    expect(query.mock.calls.map(call => call[0])).not.toContain('8')
    expect(after.liveStatuses['8']).toBe(before.liveStatuses['8'])
    expect(after.rooms).toBe(before.rooms)
    expect(after.paused).toBe(before.paused)
    expect(after.playback).toBe(before.playback)
    expect(after.checkingStatus).toEqual({})
  })
  it('未知状态和已暂停但残留playing事件的房间也可刷新，不被旧播放标记挡住', async () => {
    useBoard.setState({ liveStatuses: {}, playback: { '6': { phase: 'playing' }, '8': { phase: 'playing' } } })
    const query = vi.fn(async (_id: string) => ({ ok: true as const, data: { state: 'offline' as const, checkedAt: Date.now() } }))
    expect(await refreshRoomStatuses(query)).toEqual({ checked: 3, started: 0, failed: 0 })
    expect(query.mock.calls.map(call => call[0])).toEqual(['6', '7', '9'])
    expect(useBoard.getState().liveStatuses['6'].state).toBe('offline')
    expect(useBoard.getState().paused['6']).toBe(true)
  })
  it('并发刷新不重复查询，已删除房间及更旧的响应不得写回', async () => {
    let finish!: (value: { ok: true; data: { state: 'live'; checkedAt: number } }) => void
    const query = vi.fn((_id: string) => new Promise<{ ok: true; data: { state: 'live'; checkedAt: number } }>(resolve => { finish = resolve }))
    const first = queryRoomStatuses(['6'], query)
    expect(await queryRoomStatuses(['6'], query)).toEqual({ checked: 0, started: 0, failed: 0 })
    expect(query).toHaveBeenCalledTimes(1)
    useBoard.getState().remove('6')
    finish({ ok: true, data: { state: 'live', checkedAt: Date.now() } })
    await first
    expect(useBoard.getState().liveStatuses['6']).toBeUndefined()
    expect(useBoard.getState().checkingStatus['6']).toBeUndefined()
    useBoard.getState().setLiveStatus('7', { state: 'live', checkedAt: 20 })
    useBoard.getState().setLiveStatus('7', { state: 'offline', checkedAt: 10 })
    expect(useBoard.getState().liveStatuses['7']).toEqual({ state: 'live', checkedAt: 20 })
  })
  it('过时的下播查询不能把正在播放的房间变成红叉', () => {
    useBoard.getState().setLiveStatus('8', { state: 'offline', checkedAt: 50 })
    expect(useBoard.getState().liveStatuses['8'].state).toBe('live')
  })
  it('限制公开状态请求并发为3，不触碰媒体播放器', async () => {
    let active = 0, maxActive = 0
    const waiting: (() => void)[] = []
    const query = vi.fn(async (_id: string) => {
      active++; maxActive = Math.max(active, maxActive)
      await new Promise<void>(resolve => waiting.push(resolve))
      active--
      return { ok: true as const, data: { state: 'offline' as const, checkedAt: Date.now() } }
    })
    const promise = queryRoomStatuses(['6', '7', '9', '6', '8'], query)
    expect(query).toHaveBeenCalledTimes(3)
    waiting.splice(0).forEach(resolve => resolve())
    await promise
    expect(maxActive).toBe(3)
    expect(useBoard.getState().playback['8'].phase).toBe('playing')
  })
})

describe('公开状态接口', () => {
  it('每房只查询 get_info，不请求取流地址/主播/媒体，不带 Cookie', async () => {
    const request = vi.fn(async (value: URL | string, init: RequestInit) => {
      const url = new URL(value)
      expect(url.hostname).toBe('api.live.bilibili.com')
      expect(url.pathname).toBe('/room/v1/Room/get_info')
      expect(init.credentials).toBe('omit')
      expect(new Headers(init.headers).has('Cookie')).toBe(false)
      return Response.json({ code: 0, data: { live_status: url.searchParams.get('room_id') === '6' ? 0 : 1 } })
    })
    vi.stubGlobal('fetch', request)
    const service = new LiveService()
    try {
      expect(await service.checkStatus('6')).toMatchObject({ state: 'offline', checkedAt: expect.any(Number) })
      expect(await service.checkStatus('7')).toMatchObject({ state: 'live' })
      expect(request).toHaveBeenCalledTimes(2)
      await expect(service.checkStatus('http://localhost')).rejects.toThrow()
      expect(request).toHaveBeenCalledTimes(2)
    } finally { service.dispose() }
  })
  it('平台失败或无有效状态时明确失败，不把网络错误当成未开播', async () => {
    const service = new LiveService()
    try {
      for (const response of [{ code: -400 }, { code: 0, data: {} }, { code: 0, data: { live_status: '0' } }]) {
        vi.stubGlobal('fetch', vi.fn(async () => Response.json(response)))
        await expect(service.checkStatus('6')).rejects.toThrow()
      }
    } finally { service.dispose() }
  })
})
