import { createHash } from 'node:crypto'
import { AccountError } from '../accounts/model'

const mixin = [46, 47, 18, 2, 53, 8, 23, 32, 15, 50, 10, 31, 58, 3, 45, 35, 27, 43, 5, 49, 33, 9, 42, 19, 29, 28, 14, 39, 12, 38, 41, 13]
export function signRoomQuery(params: Record<string, string>, img: string, sub: string, now = Date.now()): string {
  const key = (value: string) => { try { return /\/([a-f0-9]{32})\.png$/.exec(new URL(value).pathname)?.[1] } catch { return undefined } }
  const first = key(img), second = key(sub)
  if (!first || !second) throw new AccountError('平台未提供有效进房签名，请稍后重试')
  const combined = first + second, secret = mixin.map(index => combined[index]).join('')
  const values = { ...params, wts: String(Math.floor(now / 1000)) }
  const query = Object.entries(values).sort(([a], [b]) => a.localeCompare(b)).map(([name, value]) => `${encodeURIComponent(name)}=${encodeURIComponent(value.replace(/[!'()*]/g, ''))}`).join('&')
  return `${query}&w_rid=${createHash('md5').update(query + secret).digest('hex')}`
}
export function roomPacket(operation: number, body: string): Buffer {
  const bytes = Buffer.from(body), result = Buffer.alloc(16 + bytes.length)
  result.writeUInt32BE(result.length, 0); result.writeUInt16BE(16, 4); result.writeUInt16BE(1, 6)
  result.writeUInt32BE(operation, 8); result.writeUInt32BE(1, 12); bytes.copy(result, 16)
  return result
}
/** 仅解析认证和保活响应，其他弹幕/礼物消息不解压、不保存、不传给UI。 */
export function readRoomPackets(data: ArrayBuffer | ArrayBufferView): { authenticated?: boolean; heartbeat: boolean } {
  const bytes = ArrayBuffer.isView(data) ? Buffer.from(data.buffer, data.byteOffset, data.byteLength) : Buffer.from(data)
  if (bytes.length > 2 * 1024 * 1024) throw new AccountError('进房连接返回异常数据')
  const result: { authenticated?: boolean; heartbeat: boolean } = { heartbeat: false }
  let offset = 0
  while (offset < bytes.length) {
    if (bytes.length - offset < 16) throw new AccountError('进房连接返回异常数据')
    const length = bytes.readUInt32BE(offset), header = bytes.readUInt16BE(offset + 4), version = bytes.readUInt16BE(offset + 6), op = bytes.readUInt32BE(offset + 8)
    if (header < 16 || length < header || offset + length > bytes.length) throw new AccountError('进房连接返回异常数据')
    if (op === 8 && version <= 1) {
      try { result.authenticated = JSON.parse(bytes.subarray(offset + header, offset + length).toString('utf8')).code === 0 }
      catch { throw new AccountError('进房认证返回无效结果') }
    }
    if (op === 3) result.heartbeat = true
    offset += length
  }
  return result
}
export function roomSocketURL(host: unknown, port: unknown): string | undefined {
  if (typeof host !== 'string' || !/^[a-z0-9-]+(?:\.[a-z0-9-]+)*\.chat\.bilibili\.com$/.test(host) || ![443, 2245].includes(Number(port))) return undefined
  return `wss://${host}:${Number(port)}/sub`
}
