import { mkdir, writeFile } from 'node:fs/promises'
import { createHash } from 'node:crypto'
import { resolve } from 'node:path'

// 只调用公开取流接口并有限读取 FLV 头；无 Cookie、网页、弹幕连接或进房上报。
const rooms = process.argv.slice(2)
if (!rooms.length || rooms.some(id => !/^[1-9]\d{0,11}$/.test(id))) throw new Error('用法：node scripts/quality-check.mjs <房间ID> ...')
const output = resolve('_ai_work', `quality-check-${Date.now()}`)
await mkdir(output, { recursive: true })
const headers = { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/142.0.0.0 Safari/537.36', Referer: 'https://live.bilibili.com/', Origin: 'https://live.bilibili.com' }
function metadata(buffer) {
  if (buffer.subarray(0, 3).toString() !== 'FLV' || buffer.length < 13) return undefined
  let offset = buffer.readUInt32BE(5) + 4
  while (offset + 11 <= buffer.length) {
    const size = buffer.readUIntBE(offset + 1, 3), end = offset + 11 + size
    if (end > buffer.length) return undefined
    if (buffer[offset] === 18) {
      // AVC FLV 的 onMetaData 中，宽高、帧率、码率使用 AMF0 数值。
      const body = buffer.subarray(offset + 11, end), values = {}
      for (const key of ['width', 'height', 'framerate', 'videodatarate', 'audiodatarate']) {
        const name = Buffer.from(key), at = body.indexOf(name)
        if (at >= 2 && body.readUInt16BE(at - 2) === name.length && body[at + name.length] === 0 && at + name.length + 9 <= body.length) values[key] = body.readDoubleBE(at + name.length + 1)
      }
      if (Object.keys(values).length) return values
    }
    offset = end + 4
  }
}
async function readMetadata(url) {
  const parsed = new URL(url)
  if (parsed.protocol !== 'https:' || !['bilivideo.com', 'bilivideo.cn'].some(domain => parsed.hostname.endsWith(`.${domain}`))) throw new Error('不受信任的媒体 URL')
  const controller = new AbortController(), timer = setTimeout(() => controller.abort(), 8000)
  let reader
  try {
    const response = await fetch(url, { headers, credentials: 'omit', redirect: 'error', signal: controller.signal })
    if (!response.ok || !response.body) return { http: response.status }
    reader = response.body.getReader()
    let buffer = Buffer.alloc(0)
    while (buffer.length < 256 * 1024) {
      const chunk = await reader.read()
      if (chunk.done) break
      buffer = Buffer.concat([buffer, chunk.value])
      const values = metadata(buffer)
      if (values) return { http: response.status, ...values }
    }
    return { http: response.status, metadata: 'not-found-in-prefix' }
  } finally { clearTimeout(timer); await reader?.cancel().catch(() => {}); controller.abort() }
}
const results = []
for (const roomId of rooms) {
  for (const [qn, scenario] of [['250', '2'], ['10000', '2'], ['80', '2'], ['80', undefined], ['10000', undefined]]) {
    const row = { roomId, requestQn: Number(qn), scenario: scenario || 'omitted' }
    try {
      const params = new URLSearchParams({ room_id: roomId, no_playurl: '0', mask: '1', qn, platform: 'web', protocol: '0', format: '0', codec: '0' })
      if (scenario) params.set('special_scenario', scenario)
      const response = await fetch(`https://api.live.bilibili.com/xlive/web-room/v2/index/getRoomPlayInfo?${params}`, { headers, credentials: 'omit', redirect: 'error', signal: AbortSignal.timeout(10000) })
      row.http = response.status
      if (response.ok) {
        const result = await response.json(), data = result.data
        row.code = result.code; row.liveStatus = data?.live_status
        const playurl = data?.playurl_info?.playurl
        const format = playurl?.stream?.find(stream => stream.protocol_name === 'http_stream')?.format?.find(format => format.format_name === 'flv')
        const codec = format?.codec?.find(codec => codec.codec_name === 'avc')
        if (codec) {
          row.actualQn = codec.current_qn; row.availableQn = codec.accept_qn
          row.actualLabel = playurl.g_qn_desc?.find(item => item.qn === codec.current_qn)?.desc
          row.pathHash = createHash('sha256').update(codec.base_url).digest('hex').slice(0, 16)
          row.media = await readMetadata(codec.url_info[0].host + codec.base_url + codec.url_info[0].extra)
        }
      }
    } catch (error) { row.error = error.name === 'AbortError' ? 'timeout' : error.message }
    results.push(row)
    console.log(JSON.stringify(row))
  }
}
await writeFile(resolve(output, 'result.json'), JSON.stringify({ at: new Date().toISOString(), results }, null, 2))
console.log(`Report: ${output}`)
