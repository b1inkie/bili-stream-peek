import { describe, expect, it } from 'vitest'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { chooseStream, isMediaURL } from '../src/main/bilibili'
import { WorkspaceStore } from '../src/main/storage'
import { roomIdSchema, workspaceSchema } from '../src/shared/contracts'
import { addTile, arrangeTiles, newTile } from '../src/shared/layout'
import { roomDisplayName } from '../src/shared/room-name'

describe('输入和画布状态', () => {
  it('拒绝网址、路径、非数字与越界尺寸', () => {
    for (const id of ['0', '-1', 'https://live.bilibili.com/6', '../6', '12a', '1'.repeat(13)]) expect(roomIdSchema.safeParse(id).success).toBe(false)
    expect(roomIdSchema.parse(' 6 ')).toBe('6')
    expect(workspaceSchema.safeParse({ version: 1, rooms: [{ ...newTile('6', 0, 1000), width: -1 }] }).success).toBe(false)
  })
  it('排列不重叠、位置在正坐标，保留房间偏好', () => {
    const rooms = Array.from({ length: 8 }, (_, index) => newTile(String(index + 1), index, 1000))
    const arranged = arrangeTiles(rooms, 960)
    expect(new Set(arranged.map(room => `${room.x},${room.y}`)).size).toBe(8)
    for (const room of arranged) { expect(room.x).toBeGreaterThanOrEqual(0); expect(room.width).toBeGreaterThanOrEqual(280); expect(room.muted).toBe(true) }
    expect(() => addTile(rooms, '1', 1000, 'preview')).toThrow('已经')
  })
  it('侧栏只使用主播昵称，不以标题或数字房间号替代，兼容旧布局', () => {
    expect(roomDisplayName({ title: '直播标题', anchor: ' 主播 ' })).toBe('主播')
    expect(roomDisplayName({ anchor: '主播' })).toBe('主播')
    expect(roomDisplayName({ title: '直播标题' })).toBe('主播昵称待获取')
    expect(roomDisplayName({})).toBe('主播昵称待获取')
    const legacy = workspaceSchema.parse({ version: 1, rooms: [newTile('6', 0, 1000)] })
    expect(legacy.rooms[0].title).toBeUndefined()
    const named = workspaceSchema.parse({ version: 1, rooms: [{ ...legacy.rooms[0], title: '直播标题', anchor: '主播' }] })
    expect(named.rooms[0].title).toBe('直播标题')
  })
  it('控件显示开关兼容旧布局且严格接收布尔值', () => {
    expect(workspaceSchema.parse({ version: 1, rooms: [] }).controlsOnFocus).toBeUndefined()
    expect(workspaceSchema.parse({ version: 1, rooms: [], controlsOnFocus: false }).controlsOnFocus).toBe(false)
    expect(workspaceSchema.safeParse({ version: 1, rooms: [], controlsOnFocus: 'false' }).success).toBe(false)
  })
})
describe('媒体请求边界', () => {
  it('只允许指定 HTTPS CDN，不接受伪后缀、用户凭据和本地地址', () => {
    expect(isMediaURL('https://cn-live.example.bilivideo.com/live/a.flv?token=x')).toBe(true)
    for (const url of ['http://a.bilivideo.com/a', 'https://evilbilivideo.com/a', 'https://a.bilivideo.com.evil.com/a', 'https://localhost/a', 'https://a.bilivideo.com:999/a', 'https://user:pass@a.bilivideo.com/a']) expect(isMediaURL(url)).toBe(false)
  })
  it('选择 AVC FLV 并保留签名，拒绝受限/下播/不支持的流', () => {
    const data = { live_status: 1, playurl_info: { playurl: { g_qn_desc: [{ qn: 250, desc: '高清' }], stream: [{ protocol_name: 'http_stream', format: [{ format_name: 'flv', codec: [{ codec_name: 'avc', current_qn: 250, base_url: '/live.flv', url_info: [{ host: 'https://a.bilivideo.com', extra: '?deadline=123&sign=abc' }] }] }] }] } } }
    expect(chooseStream(data)).toEqual({ urls: ['https://a.bilivideo.com/live.flv?deadline=123&sign=abc'], qn: 250, label: '高清', qualities: [{ qn: 250, label: '高清' }] })
    expect(() => chooseStream({ ...data, encrypted: true })).toThrow('受限')
    expect(() => chooseStream({ ...data, live_status: 0 })).toThrow('未开播')
    expect(() => chooseStream({ live_status: 1 })).toThrow('AVC')
  })
})
describe('布局持久化', () => {
  it('所有持久化UI设置和卡片外观重开后完整恢复，不把临时凭据或发送草稿写入布局', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'peek-workspace-ui-'))
    try {
      const store = new WorkspaceStore(join(directory, 'workspace.json'))
      const rooms = [{ ...newTile('6', 0, 1000), cardClosed: true, danmakuEnabled: true, muted: false, volume: 0.35, quality: 150, commentPreferences: { pinned: true, placement: 'inside' as const, hideAfter: 60, opacity: 30, fontSize: 20 } }]
      await store.save({ version: 1, rooms, paused: { '6': true }, controlsOnFocus: false, avoidOverlap: true, arrangementGap: 0, danmakuStyle: 'comments', defaultQuality: 'high', sidebarOpen: false })
      const restored = await new WorkspaceStore(join(directory, 'workspace.json')).load()
      expect(restored).toEqual({ version: 1, rooms, paused: { '6': true }, controlsOnFocus: false, avoidOverlap: true, arrangementGap: 0, danmakuStyle: 'comments', defaultQuality: 'high', sidebarOpen: false })
      expect(workspaceSchema.safeParse({ ...restored, sidebarOpen: 'false' }).success).toBe(false)
      expect(workspaceSchema.safeParse({ ...restored, defaultQuality: 'unknown' }).success).toBe(false)
      expect(JSON.stringify(workspaceSchema.parse({ ...restored, cookie: 'not-saved', draft: 'not-saved' }))).not.toContain('not-saved')
    } finally { await rm(directory, { recursive: true }) }
  })
  it('串行原子保存，重新打开不变；损坏文件不覆盖', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'peek-unit-'))
    try {
      const file = join(directory, 'workspace.json'), store = new WorkspaceStore(file)
      expect((await store.load()).rooms).toEqual([])
      await Promise.all([store.save({ version: 1, rooms: [newTile('6', 0, 1000)] }), store.save({ version: 1, rooms: [{ ...newTile('7', 1, 1000), title: '直播标题', anchor: '主播' }], paused: { '7': true }, controlsOnFocus: false })])
      const restored = await new WorkspaceStore(file).load()
      expect(restored.rooms[0]).toMatchObject({ id: '7', title: '直播标题', anchor: '主播' })
      expect(restored.paused).toEqual({ '7': true })
      expect(restored.controlsOnFocus).toBe(false)
      await writeFile(file, 'broken')
      await expect(store.load()).rejects.toThrow('原文件已保留')
      expect(await readFile(file, 'utf8')).toBe('broken')
    } finally { await rm(directory, { recursive: true }) }
  })
})
