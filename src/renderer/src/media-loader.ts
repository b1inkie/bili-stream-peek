import mpegts from 'mpegts.js'

/**
 * 支持立即中止的流式加载器。
 * mpegts 默认 Chrome loader 在 buffering 时延迟 abort；主进程随即释放媒体后，
 * 它会在销毁回调后抛出异步异常。本实现先失效本轮读取，再取消 reader/fetch。
 * 不修改依赖，不吞掉运行期间的网络错误。
 */
export class MediaLoader extends mpegts.BaseLoader {
  private controller?: AbortController
  private reader?: ReadableStreamDefaultReader<Uint8Array>
  private generation = 0
  constructor(private seek: mpegts.SeekHandler, _config: mpegts.Config) {
    super('peek-stream-loader')
    this._needStash = false
  }
  open(source: mpegts.MediaSegment, range: mpegts.Range): void {
    this.abort()
    const generation = ++this.generation
    const controller = new AbortController()
    this.controller = controller
    this._status = mpegts.LoaderStatus.kConnecting
    void (async () => {
      let received = 0
      try {
        const request = this.seek.getConfig(source.url, range)
        const response = await fetch(request.url, { headers: request.headers as HeadersInit, credentials: 'omit', signal: controller.signal })
        if (generation !== this.generation) { await response.body?.cancel(); return }
        if (!response.ok || !response.body) throw new Error(`媒体请求失败（HTTP ${response.status}）`)
        const reader = response.body.getReader()
        this.reader = reader
        this._status = mpegts.LoaderStatus.kBuffering
        while (generation === this.generation) {
          const chunk = await reader.read()
          if (generation !== this.generation) return
          if (chunk.done) {
            this._status = mpegts.LoaderStatus.kComplete
            this.onComplete?.(range.from, range.from + received - 1)
            return
          }
          const buffer = chunk.value.slice().buffer
          const start = range.from + received
          received += buffer.byteLength
          this.onDataArrival?.(buffer, start, received)
        }
      } catch (error) {
        if (generation !== this.generation || controller.signal.aborted) return
        this._status = mpegts.LoaderStatus.kError
        // 避免在错误回调中销毁读取栈造成递归；只报告仍有效的会话。
        queueMicrotask(() => {
          // 上游声明把回调参数误写成常量对象类型；运行时要求 'Exception' 字符串。
          if (generation === this.generation) this.onError?.(mpegts.LoaderErrors.EXCEPTION as unknown as Parameters<mpegts.BaseLoader['onError']>[0], { code: -1, msg: error instanceof Error ? error.message : '媒体连接失败' })
        })
      }
    })()
  }
  abort(): void {
    this.generation++
    const reader = this.reader
    this.reader = undefined
    void reader?.cancel().catch(() => {})
    this.controller?.abort()
    this.controller = undefined
    this._status = mpegts.LoaderStatus.kIdle
  }
  destroy(): void { this.abort(); super.destroy() }
}
