import { describe, expect, it } from 'vitest'
import { brotliCompressSync, deflateSync } from 'node:zlib'
import { readDanmakuPackets } from '../src/main/danmaku/protocol'
import { roomPacket } from '../src/main/room-entry/protocol'
import { scheduleDanmaku } from '../src/shared/danmaku-layout'
import { danmakuReadSchema } from '../src/shared/danmaku'
import { newTile } from '../src/shared/layout'
import { workspaceSchema } from '../src/shared/contracts'

const chat = (text: string, color: unknown = 0xff00aa, username: unknown = '测试昵称') => roomPacket(5, JSON.stringify({ cmd: 'DANMU_MSG:4:0:2:2:2:0', info: [[0, 1, 25, color], text, [123, username]] }))
function compressed(body: Buffer, version: 2 | 3) {
  const packet = roomPacket(5, '')
  const content = version === 2 ? deflateSync(body) : brotliCompressSync(body)
  const bytes = Buffer.concat([packet, content]); bytes.writeUInt32BE(bytes.length); bytes.writeUInt16BE(version, 6)
  return bytes
}
describe('游客弹幕安全解析', () => {
  it('认证/保活与合并消息正确，仅输出正文颜色和平台昵称，忽略UID和互动/礼物', () => {
    const value = readDanmakuPackets(Buffer.concat([roomPacket(8, '{"code":0}'), roomPacket(3, '1234'), chat('你好'), roomPacket(5, '{"cmd":"INTERACT_WORD_V2","data":{"uid":123}}')]))
    expect(value).toEqual({ authenticated: true, heartbeat: true, messages: [{ text: '你好', color: '#ff00aa', username: '测试昵称' }] })
    expect(JSON.stringify(value)).not.toMatch(/uid|123/)
    expect(readDanmakuPackets(roomPacket(8, '{"code":-101}')).authenticated).toBe(false)
    expect(readDanmakuPackets(roomPacket(5, 'invalid-json')).messages).toEqual([])
  })
  it.each([2, 3] as const)('支持协议版本%s压缩及多条内层消息', version => {
    const result = readDanmakuPackets(compressed(Buffer.concat([chat('第一条'), chat('第二条', 16777215)]), version))
    expect(result.messages).toEqual([{ text: '第一条', color: '#ff00aa', username: '测试昵称' }, { text: '第二条', color: '#ffffff', username: '测试昵称' }])
  })
  it('消除控制/双向文本符号、限制文本长度和每包数量，颜色只允许合法整数', () => {
    const value = readDanmakuPackets(chat('\u0000\n hello\u202e world\u2066\t', 'red;position:fixed'))
    expect(value.messages).toEqual([{ text: 'hello world', color: '#ffffff', username: '测试昵称' }])
    expect(readDanmakuPackets(chat('字'.repeat(400))).messages[0].text).toHaveLength(200)
    expect(readDanmakuPackets(Buffer.concat(Array.from({ length: 150 }, () => chat('text')))).messages).toHaveLength(100)
    expect(readDanmakuPackets(chat('<img src=x onerror=alert(1)>')).messages[0].text).toContain('<img') // 仍是普通文本，UI不可innerHTML。
  })
  it('昵称保留平台遮蔽值、移除控制符、限制长度；缺失时留空，绝不通过UID推断身份', () => {
    expect(readDanmakuPackets(chat('正文', 0, '用***户')).messages[0].username).toBe('用***户')
    expect(readDanmakuPackets(chat('正文', 0, '\u0000\n测试\u202e\u2066')).messages[0].username).toBe('测试')
    expect(readDanmakuPackets(chat('正文', 0, '字'.repeat(100))).messages[0].username).toHaveLength(64)
    expect(readDanmakuPackets(chat('正文', 0, null)).messages[0]).not.toHaveProperty('username')
    expect(readDanmakuPackets(chat('正文', 0, '')).messages[0]).not.toHaveProperty('username')
  })
  it('平台发送时间按send_time、info[9].ts、info[0][4]顺序读取，兼容秒/毫秒且不暴露原始元数据', () => {
    const sentAt = Date.UTC(2026, 0, 1, 8, 30)
    const read = (send_time: unknown, ts: unknown, legacy: unknown) => {
      const info: unknown[] = [[0, 1, 25, 16777215, legacy], '带时间的正文', [123, '平台昵称']]
      info[9] = { ts }
      return readDanmakuPackets(roomPacket(5, JSON.stringify({ cmd: 'DANMU_MSG', send_time, info }))).messages[0]
    }
    expect(read(sentAt, (sentAt - 1000) / 1000, sentAt - 2000).sentAt).toBe(sentAt)
    expect(read(undefined, String(sentAt / 1000), undefined).sentAt).toBe(sentAt)
    expect(read(-1, 'invalid', sentAt).sentAt).toBe(sentAt)
    expect(read(undefined, undefined, sentAt / 1000).sentAt).toBe(sentAt)
    const invalid = read(0, 'not-a-date', 'https://evil.com')
    expect(invalid).not.toHaveProperty('sentAt')
    expect(invalid).not.toHaveProperty('send_time')
    expect(invalid).not.toHaveProperty('info')
  })
  it('拒绝截断、长度异常、深层递归和超预算压缩内容', () => {
    expect(() => readDanmakuPackets(Buffer.alloc(15))).toThrow()
    const broken = chat('text'); broken.writeUInt32BE(2)
    expect(() => readDanmakuPackets(broken)).toThrow()
    expect(() => readDanmakuPackets(Buffer.alloc(2 * 1024 * 1024 + 1))).toThrow()
    expect(() => readDanmakuPackets(compressed(Buffer.alloc(3 * 1024 * 1024), 2))).toThrow()
    expect(() => readDanmakuPackets(compressed(compressed(compressed(compressed(chat('text'), 3), 3), 3), 3))).toThrow()
  })
})
describe('弹幕布局、订阅与持久化边界', () => {
  it('按同速轨道完整进入后放下一条；忙时丢弃，不无限排队，不回放旧消息', () => {
    const ready = [0, 0], messages = [1, 2, 3].map(id => ({ id, text: 'text', color: '#ffffff', receivedAt: 1000 }))
    const flights = scheduleDanmaku(messages, ready, 400, 1000, () => 100)
    expect(flights.map(item => item.lane)).toEqual([0, 1])
    expect(flights[0].travel).toBe(508)
    expect(scheduleDanmaku(messages, ready, 400, 1100, () => 100)).toEqual([])
    expect(scheduleDanmaku(messages, ready, 400, 3000, () => 100)).toHaveLength(2)
    expect(scheduleDanmaku(messages, [0], 400, 10000, () => 100)).toEqual([])
  })
  it('弹幕开关默认为关闭；仅偏好持久化，不储存正文、连接token或订阅ID', () => {
    const tile = newTile('6', 0, 1200)
    expect(tile.danmakuEnabled ?? false).toBe(false)
    const data = workspaceSchema.parse({ version: 1, rooms: [{ ...tile, danmakuEnabled: true, messages: ['不保存'], token: 'not-saved' }], paused: { '6': true } })
    expect(data.rooms[0].danmakuEnabled).toBe(true)
    expect(data.paused).toEqual({ '6': true })
    expect(JSON.stringify(data)).not.toMatch(/messages|token|不保存|not-saved/)
    expect(danmakuReadSchema.safeParse({ subscription: 'https://evil.com', after: 0 }).success).toBe(false)
    expect(danmakuReadSchema.safeParse({ subscription: 'c9871ecb-2b73-42cd-90a6-4e974abb72c5', after: -1 }).success).toBe(false)
  })
})
