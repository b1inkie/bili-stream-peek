import { afterEach, describe, expect, it, vi } from 'vitest'
import { LiveService } from '../src/main/bilibili'
import { publicRoomAddress, publicSpaceAddress, roomAddressRequestSchema } from '../src/shared/room-address'
import { roomMenuHintPosition, roomMenuPosition, type MenuRect } from '../src/shared/menu-position'

afterEach(() => vi.unstubAllGlobals())
describe('复制公开房间/空间地址', () => {
  it('只接受ID和固定类型，地址由程序生成，不接受任意URL或媒体签名', () => {
    expect(publicRoomAddress('6')).toBe('https://live.bilibili.com/6')
    expect(publicSpaceAddress('3747565025627519')).toBe('https://space.bilibili.com/3747565025627519')
    expect(publicSpaceAddress('9007199254740993')).toBe('https://space.bilibili.com/9007199254740993')
    expect(publicSpaceAddress(123)).toBe('https://space.bilibili.com/123')
    for (const uid of [0, -1, null, undefined, true, {}, 1.5, Number.MAX_SAFE_INTEGER + 1, 'bad', 'https://space.bilibili.com/6']) expect(() => publicSpaceAddress(uid)).toThrow()
    for (const input of [{ roomId: 'https://evil.com', kind: 'room' }, { roomId: '6', kind: 'media' }, { roomId: '0', kind: 'space' }]) expect(roomAddressRequestSchema.safeParse(input).success).toBe(false)
  })
  it('复制直播间链接无需网络，不取媒体或读取空间网页', async () => {
    const request = vi.fn(); vi.stubGlobal('fetch', request)
    const service = new LiveService()
    try {
      expect(await service.roomAddress('6', 'room')).toBe('https://live.bilibili.com/6')
      expect(request).not.toHaveBeenCalled()
    } finally { service.dispose() }
  })
  it('只通过一次公开get_info获取空间UID，匿名且不取流、不导航', async () => {
    const request = vi.fn(async (value: URL | string, init: RequestInit) => {
      const url = new URL(value)
      expect(url.hostname).toBe('api.live.bilibili.com')
      expect(url.pathname).toBe('/room/v1/Room/get_info')
      expect(url.searchParams.get('room_id')).toBe('1967221989')
      expect(init.credentials).toBe('omit')
      expect(init.redirect).toBe('error')
      expect(new Headers(init.headers).has('Cookie')).toBe(false)
      return Response.json({ code: 0, data: { uid: '3747565025627519' } })
    })
    vi.stubGlobal('fetch', request)
    const service = new LiveService()
    try {
      expect(await service.roomAddress('1967221989', 'space')).toBe('https://space.bilibili.com/3747565025627519')
      expect(request).toHaveBeenCalledTimes(1)
      await expect(service.roomAddress('https://evil.com', 'space')).rejects.toThrow()
      await expect(service.roomAddress('6', 'any' as 'room')).rejects.toThrow()
      expect(request).toHaveBeenCalledTimes(1)
    } finally { service.dispose() }
  })
  it('无效UID、未知房间或网络错误明确失败，绝不复制无效地址或回退取流', async () => {
    const service = new LiveService()
    try {
      for (const data of [{ uid: 0 }, {}, { uid: Number.MAX_SAFE_INTEGER + 1 }, { uid: 'invalid' }]) {
        const request = vi.fn(async () => Response.json({ code: 0, data })); vi.stubGlobal('fetch', request)
        await expect(service.roomAddress('6', 'space')).rejects.toThrow('UID')
        expect(request).toHaveBeenCalledTimes(1)
      }
      vi.stubGlobal('fetch', vi.fn(async () => Response.json({ code: -400 })))
      await expect(service.roomAddress('6', 'space')).rejects.toThrow()
      vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('offline')))
      await expect(service.roomAddress('6', 'space')).rejects.toThrow('offline')
    } finally { service.dispose() }
  })
})

function rect(left: number, top: number, width: number, height: number): MenuRect {
  return { left, top, width, height, right: left + width, bottom: top + height }
}
describe('右键菜单和不遮挡选项的说明', () => {
  it('菜单位置在视口内，靠近任一边界仍保留8px间距', () => {
    expect(roomMenuPosition(150, 150, { width: 900, height: 620 }, 202, 84)).toEqual({ x: 150, y: 150 })
    expect(roomMenuPosition(899, 619, { width: 900, height: 620 }, 202, 84)).toEqual({ x: 690, y: 528 })
    expect(roomMenuPosition(-30, -30, { width: 900, height: 620 }, 202, 84)).toEqual({ x: 8, y: 8 })
  })
  it('提示始终在整个菜单侧面而非条目上，不足时换边', () => {
    for (const x of [8, 60, 260, 450, 690]) for (const y of [8, 300, 528]) {
      const menu = rect(x, y, 202, 84), row = rect(x + 5, y + 41, 192, 36)
      const hint = roomMenuHintPosition(menu, row, { width: 900, height: 620 })!
      expect(hint).not.toBeNull()
      expect(hint.x >= menu.right + 10 || hint.x + hint.width <= menu.left - 10).toBe(true)
      expect(hint.x).toBeGreaterThanOrEqual(8)
      expect(hint.x + hint.width).toBeLessThanOrEqual(892)
      expect(hint.y).toBeGreaterThanOrEqual(8)
      expect(hint.y + 120).toBeLessThanOrEqual(620)
    }
    expect(roomMenuHintPosition(rect(8, 8, 202, 84), rect(13, 13, 192, 36), { width: 900, height: 620 })!.x).toBe(220)
    const left = roomMenuHintPosition(rect(690, 528, 202, 84), rect(695, 569, 192, 36), { width: 900, height: 620 })!
    expect(left.x + left.width).toBe(680)
    expect(roomMenuHintPosition(rect(120, 50, 202, 84), rect(125, 55, 192, 36), { width: 400, height: 250 })).toBeNull()
  })
})
