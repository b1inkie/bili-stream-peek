import { normalizeEmoteUrl } from '../../shared/danmaku-emote'

interface Image { bytes: Uint8Array; type: string }
/** 表情专用静态图片代理：无登录Cookie、无重定向、无SVG/脚本，有限并发和内存缓存。 */
export class EmoteImageService {
  private cache = new Map<string, Image>()
  private pending = new Map<string, Promise<Image>>()
  private failures = new Map<string, number>()
  private controllers = new Set<AbortController>()
  private bytes = 0
  private closed = false
  constructor(private request: typeof fetch = fetch) {}
  private async load(url: string): Promise<Image> {
    const controller = new AbortController(); this.controllers.add(controller)
    try {
      const response = await this.request(url, { method: 'GET', credentials: 'omit', redirect: 'error',
        signal: AbortSignal.any([controller.signal, AbortSignal.timeout(8000)]),
        headers: { Referer: 'https://live.bilibili.com/', 'User-Agent': 'Mozilla/5.0' } })
      if (!response.ok || !response.body) { await response.body?.cancel(); throw new Error('unavailable') }
      const reader = response.body.getReader(), chunks: Uint8Array[] = []; let total = 0
      try {
        while (true) {
          const next = await reader.read()
          if (next.done) break
          total += next.value.length
          if (total > 1024 * 1024) { await reader.cancel(); throw new Error('large image') }
          chunks.push(next.value)
        }
      } finally { reader.releaseLock() }
      const data = Buffer.concat(chunks)
      const type = data.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])) ? 'image/png'
        : /^GIF8[79]a$/.test(data.subarray(0, 6).toString('ascii')) ? 'image/gif'
          : data.subarray(0, 4).toString() === 'RIFF' && data.subarray(8, 12).toString() === 'WEBP' ? 'image/webp'
            : data[0] === 255 && data[1] === 216 && data[2] === 255 ? 'image/jpeg' : undefined
      if (!type || this.closed) throw new Error('invalid image')
      const image = { bytes: new Uint8Array(data), type }
      while (this.cache.size >= 128 || this.bytes + data.length > 16 * 1024 * 1024) {
        const key = this.cache.keys().next().value
        if (!key) break
        this.bytes -= this.cache.get(key)!.bytes.length; this.cache.delete(key)
      }
      this.cache.set(url, image); this.bytes += data.length
      return image
    } finally { this.controllers.delete(controller) }
  }
  async handle(request: Request): Promise<Response> {
    if (this.closed || request.method !== 'GET') return new Response(null, { status: 405 })
    let url: string | undefined
    try {
      const source = new URL(request.url)
      if (source.protocol !== 'bili-emote:' || source.hostname !== 'image' || source.port || source.username || source.password || source.search || source.hash) throw new Error('invalid')
      url = normalizeEmoteUrl(`https:/${source.pathname}`)
    } catch { /* 无日志，拒绝任意资源与自定义路径。 */ }
    if (!url) return new Response(null, { status: 403 })
    try {
      let image = this.cache.get(url)
      if (!image) {
        if ((this.failures.get(url) ?? 0) > Date.now()) return new Response(null, { status: 404 })
        let pending = this.pending.get(url)
        if (!pending) {
          if (this.pending.size >= 16) return new Response(null, { status: 503 })
          pending = this.load(url).catch(error => {
            if (this.failures.size >= 128) this.failures.delete(this.failures.keys().next().value!)
            this.failures.set(url!, Date.now() + 30000); throw error
          }).finally(() => this.pending.delete(url!))
          this.pending.set(url, pending)
        }
        image = await pending
      }
      return new Response(image.bytes.slice().buffer as ArrayBuffer, { headers: { 'Content-Type': image.type, 'X-Content-Type-Options': 'nosniff', 'Cache-Control': 'no-store', 'Content-Security-Policy': "default-src 'none'" } })
    } catch { return new Response(null, { status: 404 }) }
  }
  dispose(): void { this.closed = true; for (const controller of this.controllers) controller.abort(); this.controllers.clear(); this.cache.clear(); this.failures.clear(); this.bytes = 0 }
}
