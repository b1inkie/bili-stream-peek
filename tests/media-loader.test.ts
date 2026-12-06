import { afterEach, describe, expect, it, vi } from 'vitest'
import type mpegts from 'mpegts.js'
vi.mock('mpegts.js', () => ({ default: {
  BaseLoader: class {
    _status = 0
    _needStash = false
    onDataArrival?: (...args: unknown[]) => void
    onError?: (...args: unknown[]) => void
    destroy() { this.onDataArrival = undefined; this.onError = undefined }
  },
  LoaderStatus: { kIdle: 0, kConnecting: 1, kBuffering: 2, kError: 3, kComplete: 4 },
  LoaderErrors: { EXCEPTION: 'Exception' }
} }))
import { MediaLoader } from '../src/renderer/src/media-loader'
const seek = { getConfig: (url: string) => ({ url, headers: {} }), removeURLParameters: (url: string) => url } as mpegts.SeekHandler
const source = { url: 'bili-media://stream/test', duration: 0 }
afterEach(() => { vi.unstubAllGlobals() })
describe('流式加载器释放回归', () => {
  it('暂停立即中止 reader/fetch，不在销毁后报告网络异常', async () => {
    let cancelled = false
    const data = new ReadableStream<Uint8Array>({ start(controller) { controller.enqueue(new Uint8Array([1, 2, 3])) }, cancel() { cancelled = true } })
    const fetchMock = vi.fn(async () => new Response(data))
    vi.stubGlobal('fetch', fetchMock)
    const loader = new MediaLoader(seek, {})
    const arrival = vi.fn(), error = vi.fn()
    loader.onDataArrival = arrival; loader.onError = error
    loader.open(source, { from: 0, to: -1 })
    await vi.waitFor(() => expect(arrival).toHaveBeenCalledTimes(1))
    loader.destroy()
    await vi.waitFor(() => expect(cancelled).toBe(true))
    expect(fetchMock.mock.calls[0]).toBeDefined()
    expect(error).not.toHaveBeenCalled()
  })
  it('仍有效的网络错误正常报告，不静默吞掉', async () => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('offline')))
    const loader = new MediaLoader(seek, {}), error = vi.fn()
    loader.onError = error
    loader.open(source, { from: 0, to: -1 })
    await vi.waitFor(() => expect(error).toHaveBeenCalledWith('Exception', { code: -1, msg: 'offline' }))
    loader.destroy()
  })
})
