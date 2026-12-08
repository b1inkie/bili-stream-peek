import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { DanmakuService } from '../src/main/danmaku/service'
import type { GuestDanmakuProvider } from '../src/main/danmaku/provider'
import type { DanmakuContent } from '../src/shared/danmaku'

beforeEach(() => vi.useFakeTimers())
afterEach(() => vi.useRealTimers())
function fixture() {
  let emit!: (items: DanmakuContent[]) => void, disconnect!: () => void
  const close = vi.fn(), provider: GuestDanmakuProvider = { connect: vi.fn(async (_id, _signal, messages, disconnected) => { emit = messages; disconnect = disconnected; return { close } }) }
  const service = new DanmakuService(provider)
  return { service, provider, close, emit: (items: DanmakuContent[]) => emit(items), disconnect: () => disconnect() }
}
async function turns() { await Promise.resolve(); await Promise.resolve() }
describe('独立游客弹幕有界会话', () => {
  it('显式启动后只读增量，无账号API；队列有界，返回复制，停止清理且忽略晚到消息', async () => {
    const f = fixture(), id = f.service.start('6')
    expect(f.service.read(id, 0).phase).toBe('connecting')
    await turns()
    f.emit(Array.from({ length: 100 }, (_, i) => ({ text: `text${i}`, color: '#ffffff' })))
    f.emit([{ text: 'last', color: '#ffffff', username: '用***户' }])
    const result = f.service.read(id, 0)
    expect(result.phase).toBe('connected'); expect(result.cursor).toBe(100); expect(result.messages).toHaveLength(100)
    const next = f.service.read(id, result.cursor)
    expect(next.messages.at(-1)!.username).toBe('用***户')
    expect(f.service.read(id, next.cursor).messages).toEqual([])
    result.messages[0].text = '不能修改内部状态'
    expect(f.service.read(id, 0).messages[0].text).not.toBe('不能修改内部状态')
    const call = vi.mocked(f.provider.connect).mock.calls[0]
    expect(call[0]).toBe('6'); expect(call[1]).toBeInstanceOf(AbortSignal)
    expect(call).toHaveLength(4) // 没有Credentials或账号参数。
    f.service.stop(id); f.emit([{ text: 'late', color: '#ffffff' }])
    expect(f.close).toHaveBeenCalledTimes(1); expect(call[1].aborted).toBe(true)
    expect(() => f.service.read(id, 0)).toThrow('结束')
    f.service.dispose()
  })
  it('平台发送时间与本机接收时间独立传递，缓存不会因短暂不读或消息发送较早而丢失', async () => {
    const receivedAt = Date.now(), sentAt = receivedAt - 60 * 60 * 1000
    const f = fixture(), id = f.service.start('6'); await turns()
    try {
      f.emit([{ text: '有时间戳', color: '#ffffff', sentAt }, { text: '无时间戳', color: '#ffffff' }])
      const messages = f.service.read(id, 0).messages
      expect(messages[0]).toMatchObject({ sentAt, receivedAt })
      expect(messages[1].receivedAt).toBe(receivedAt)
      expect(messages[1]).not.toHaveProperty('sentAt')
      await vi.advanceTimersByTimeAsync(10001)
      expect(f.service.read(id, 0).messages).toHaveLength(2)
    } finally { f.service.dispose() }
  })
  it('同房新订阅代替旧订阅，旧清理不能杀掉新会话；暂停/收起/删除通过retain关闭', async () => {
    const f = fixture(), old = f.service.start('6')
    await turns()
    const current = f.service.start('6'); await turns()
    expect(current).not.toBe(old)
    expect(f.close).toHaveBeenCalledTimes(1)
    f.service.stop(old)
    expect(f.service.read(current, 0).phase).toBe('connected')
    const other = f.service.start('7'); await turns()
    f.service.retain(['7'])
    expect(() => f.service.read(current, 0)).toThrow()
    expect(f.service.read(other, 0).phase).toBe('connected')
    f.service.retain([])
    expect(() => f.service.read(other, 0)).toThrow()
    f.service.dispose()
  })
  it('断线和网络失败显示错误，不自动重连、不透传含token的原始异常', async () => {
    const f = fixture(), id = f.service.start('6'); await turns()
    f.disconnect()
    expect(f.service.read(id, 0)).toMatchObject({ phase: 'error', mode: 'guest', revision: 1, error: '弹幕已断开，请关闭后重新开启' })
    expect(f.close).toHaveBeenCalledTimes(1)
    vi.mocked(f.provider.connect).mockRejectedValueOnce(new Error('unsafe-token'))
    const failed = f.service.start('7'); await turns(); await turns()
    expect(f.service.read(failed, 0).phase).toBe('error')
    expect(JSON.stringify(f.service.read(failed, 0))).not.toContain('unsafe-token')
    expect(f.provider.connect).toHaveBeenCalledTimes(2)
    f.service.dispose()
  })
  it('晚到连接主动关闭；renderer消失后租约到期自动回收，dispose不再接入', async () => {
    const f = fixture()
    let finish!: (value: { close: typeof f.close }) => void
    vi.mocked(f.provider.connect).mockImplementationOnce(() => new Promise(resolve => { finish = resolve }))
    const late = f.service.start('6'); f.service.stop(late); finish({ close: f.close }); await turns()
    expect(f.close).toHaveBeenCalledTimes(1)
    const id = f.service.start('7'); await turns()
    await vi.advanceTimersByTimeAsync(20000)
    expect(() => f.service.read(id, 0)).toThrow('结束')
    expect(f.close).toHaveBeenCalledTimes(2)
    f.service.dispose()
    expect(() => f.service.start('8')).toThrow('关闭')
  })
})
