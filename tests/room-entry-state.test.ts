import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { observeRoomEntries, refreshRoomEntries, useRoomEntries } from '../src/renderer/src/room-entry-state'
import type { RoomEntryStatus } from '../src/shared/room-entry'

const list = vi.fn()
beforeEach(() => { vi.useFakeTimers(); list.mockReset(); useRoomEntries.setState({ entries: {} }); vi.stubGlobal('window', { peek: { roomEntry: { list } } }) })
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals() })
const status: RoomEntryStatus = { roomId: '6', accountId: 'test-id', accountName: '测试', phase: 'entered' }
describe('主进程进房状态同步', () => {
  it('较旧的状态响应不能覆盖较新的退出结果', async () => {
    let finish!: (value: unknown) => void
    list.mockImplementationOnce(() => new Promise(resolve => { finish = resolve })).mockResolvedValueOnce({ ok: true, data: [] })
    const old = refreshRoomEntries()
    await refreshRoomEntries()
    finish({ ok: true, data: [status] }); await old
    expect(useRoomEntries.getState().entries).toEqual({})
  })
  it('所有卡片共享串行轮询，不重入，不因临时查询失败伪造退出；最后一个卸载停止', async () => {
    list.mockResolvedValue({ ok: true, data: [status] })
    const one = observeRoomEntries(), two = observeRoomEntries()
    try {
      await vi.advanceTimersByTimeAsync(0)
      expect(list).toHaveBeenCalledTimes(1)
      expect(useRoomEntries.getState().entries['6']).toEqual(status)
      list.mockResolvedValueOnce({ ok: false, error: '临时失败' })
      await vi.advanceTimersByTimeAsync(1000)
      expect(useRoomEntries.getState().entries['6']).toEqual(status)
      one()
      await vi.advanceTimersByTimeAsync(1000)
      expect(list).toHaveBeenCalledTimes(3)
    } finally { two() }
    await vi.advanceTimersByTimeAsync(5000)
    expect(list).toHaveBeenCalledTimes(3)
  })
})
