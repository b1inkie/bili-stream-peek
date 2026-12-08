import { brotliDecompressSync, inflateSync } from 'node:zlib'
import type { DanmakuContent } from '../../shared/danmaku'
import { parseDanmakuTimestamp } from '../../shared/danmaku-time'
import { readDanmakuEmotes } from './emotes'

export interface DanmakuPacketResult { authenticated?: boolean; heartbeat: boolean; messages: DanmakuContent[] }
const MAX_BYTES = 2 * 1024 * 1024
/** 有界解析JSON/zlib/Brotli；仅输出正文、颜色、平台昵称和发送时间，不输出UID、礼物或进房事件。 */
export function readDanmakuPackets(data: ArrayBuffer | ArrayBufferView): DanmakuPacketResult {
  const input = ArrayBuffer.isView(data) ? Buffer.from(data.buffer, data.byteOffset, data.byteLength) : Buffer.from(data)
  const result: DanmakuPacketResult = { heartbeat: false, messages: [] }
  let budget = MAX_BYTES, count = 0
  const parse = (bytes: Buffer, depth: number) => {
    budget -= bytes.length
    if (depth > 3 || budget < 0) throw new Error('弹幕数据超出安全限制')
    for (let offset = 0; offset < bytes.length;) {
      if (++count > 4096 || bytes.length - offset < 16) throw new Error('弹幕数据格式异常')
      const length = bytes.readUInt32BE(offset), header = bytes.readUInt16BE(offset + 4), version = bytes.readUInt16BE(offset + 6), op = bytes.readUInt32BE(offset + 8)
      if (header < 16 || length < header || offset + length > bytes.length) throw new Error('弹幕数据格式异常')
      const body = bytes.subarray(offset + header, offset + length)
      if ((version === 2 || version === 3) && op === 5) {
        if (depth >= 3 || budget <= 0) throw new Error('弹幕数据超出安全限制')
        parse(version === 2 ? inflateSync(body, { maxOutputLength: budget }) : brotliDecompressSync(body, { maxOutputLength: budget }), depth + 1)
      } else if (version <= 1) {
        if (op === 8) {
          try { result.authenticated = JSON.parse(body.toString()).code === 0 } catch { throw new Error('弹幕认证结果无效') }
        } else if (op === 3) result.heartbeat = true
        else if (op === 5 && body.length <= 64 * 1024) {
          let value: any
          try { value = JSON.parse(body.toString()) } catch { offset += length; continue }
          if (typeof value?.cmd === 'string' && value.cmd.split(':')[0] === 'DANMU_MSG' && typeof value.info?.[1] === 'string') {
            const text = value.info[1].replace(/[\x00-\x1f\x7f\u202a-\u202e\u2066-\u2069]/g, '').trim().slice(0, 200)
            const color = value.info?.[0]?.[3]
            const rawName = value.info?.[2]?.[1]
            const username = typeof rawName === 'string' ? rawName.replace(/[\x00-\x1f\x7f\u202a-\u202e\u2066-\u2069]/g, '').trim().slice(0, 64) : ''
            const sentAt = parseDanmakuTimestamp(value.send_time) ?? parseDanmakuTimestamp(value.info?.[9]?.ts) ?? parseDanmakuTimestamp(value.info?.[0]?.[4])
            const emotes = readDanmakuEmotes(value.info, text)
            if (text && result.messages.length < 100) result.messages.push({ text, color: Number.isInteger(color) && color >= 0 && color <= 0xffffff ? `#${color.toString(16).padStart(6, '0')}` : '#ffffff', ...(username ? { username } : {}), ...(sentAt !== undefined ? { sentAt } : {}), ...(emotes ? { emotes } : {}) })
          }
        }
      }
      offset += length
    }
  }
  parse(input, 0)
  return result
}
