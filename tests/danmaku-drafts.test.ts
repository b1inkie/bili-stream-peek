import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { randomUUID } from 'node:crypto'
import { useDanmakuDrafts, setDanmakuDraft, sendDanmakuDraft } from '../src/renderer/src/danmaku-drafts'
import { useRoomEntries } from '../src/renderer/src/room-entry-state'
import type { RoomEntryStatus } from '../src/shared/room-entry'

const session: RoomEntryStatus = { roomId: '6', accountId: randomUUID(), accountName: '绑定账号', phase: 'entered', sessionId: randomUUID() }
const send = vi.fn(), list = vi.fn()
beforeEach(() => {
  useDanmakuDrafts.setState({ drafts: {} }); useRoomEntries.setState({ entries: { '6': session } }); send.mockReset(); list.mockReset()
  send.mockResolvedValue({ ok: true, data: null }); list.mockResolvedValue({ ok: true, data: [session] })
  vi.stubGlobal('window', { peek: { danmakuSend: { send }, roomEntry: { list } } })
})
afterEach(() => { useDanmakuDrafts.setState({ drafts: {} }); useRoomEntries.setState({ entries: {} }); vi.unstubAllGlobals() })
describe('每房间临时草稿与显式发送', () => {
  it('输入只在内存保存；每房间独立，输入/切换样式不自动发送；成功后只清当前正文', async () => {
    setDanmakuDraft('6', '你好'); setDanmakuDraft('7', '另一房间草稿')
    expect(send).not.toHaveBeenCalled()
    await sendDanmakuDraft('6')
    expect(send).toHaveBeenCalledTimes(1)
    expect(send.mock.calls[0][0]).toMatchObject({ roomId: '6', sessionId: session.sessionId, text: '你好' })
    expect(send.mock.calls[0][0]).not.toHaveProperty('accountId')
    expect(send.mock.calls[0][0].requestId).toMatch(/^[a-f0-9-]{36}$/)
    expect(useDanmakuDrafts.getState().drafts['6']).toMatchObject({ text: '', sending: false, notice: '已发送', error: '' })
    expect(useDanmakuDrafts.getState().drafts['7'].text).toBe('另一房间草稿')
  })
  it('未进房/进入中/旧preload/无效正文不会发送或静默进房，草稿原样保留', async () => {
    setDanmakuDraft('6', '待发送')
    for (const status of [undefined, { ...session, phase: 'entering' as const }, { ...session, sessionId: undefined }]) {
      useRoomEntries.setState({ entries: status ? { '6': status } : {} })
      await sendDanmakuDraft('6')
      expect(send).not.toHaveBeenCalled(); expect(useDanmakuDrafts.getState().drafts['6'].text).toBe('待发送')
    }
    useRoomEntries.setState({ entries: { '6': session } })
    for (const text of [' ', '长'.repeat(21), '换\n行']) {
      setDanmakuDraft('6', text); await sendDanmakuDraft('6'); expect(send).not.toHaveBeenCalled()
    }
    vi.stubGlobal('window', { peek: {} }); setDanmakuDraft('6', '待发送'); await sendDanmakuDraft('6')
    expect(useDanmakuDrafts.getState().drafts['6'].error).toContain('Portkeeper')
    expect(list).not.toHaveBeenCalled()
  })
  it('并发只发送一次，发送过程中编辑的新正文不被成功回包清掉', async () => {
    let finish!: (value: unknown) => void
    send.mockImplementationOnce(() => new Promise(resolve => { finish = resolve }))
    setDanmakuDraft('6', '第一条')
    const pending = sendDanmakuDraft('6'); await sendDanmakuDraft('6')
    expect(send).toHaveBeenCalledTimes(1); expect(useDanmakuDrafts.getState().drafts['6'].sending).toBe(true)
    setDanmakuDraft('6', '第二条尚未发')
    finish({ ok: true, data: null }); await pending
    expect(useDanmakuDrafts.getState().drafts['6'].text).toBe('第二条尚未发')
    expect(useDanmakuDrafts.getState().drafts['6'].sending).toBe(false)
    expect(useDanmakuDrafts.getState().drafts['6'].notice).toBe('')
    expect(send).toHaveBeenCalledTimes(1)
  })
  it('失败/超时保留正文，不自动重试；只在用户再次操作时生成新requestId', async () => {
    setDanmakuDraft('6', '保留草稿')
    send.mockResolvedValueOnce({ ok: false, error: '发送频率过快' })
    await sendDanmakuDraft('6')
    const firstId = send.mock.calls[0][0].requestId
    expect(useDanmakuDrafts.getState().drafts['6']).toMatchObject({ text: '保留草稿', error: '发送频率过快', sending: false })
    expect(send).toHaveBeenCalledTimes(1)
    send.mockRejectedValueOnce(new Error('unsafe network raw'))
    await sendDanmakuDraft('6')
    expect(send.mock.calls[1][0].requestId).not.toBe(firstId)
    expect(useDanmakuDrafts.getState().drafts['6']).toMatchObject({ text: '保留草稿', sending: false })
    expect(useDanmakuDrafts.getState().drafts['6'].error).toContain('结果未确认')
    expect(useDanmakuDrafts.getState().drafts['6'].error).not.toContain('unsafe')
    await Promise.resolve(); expect(send).toHaveBeenCalledTimes(2)
  })
  it('读取当前房间绑定会话额度，40字账号可发送长于20字；切换回20后保留超限草稿不发送', async () => {
    const expanded = { ...session, danmakuLimit: { maxLength: 40, source: 'platform' as const } }
    useRoomEntries.setState({ entries: { '6': expanded } })
    setDanmakuDraft('6', '😀'.repeat(40)); await sendDanmakuDraft('6')
    expect(send).toHaveBeenCalledTimes(1)
    expect(Array.from(send.mock.calls[0][0].text)).toHaveLength(40)
    setDanmakuDraft('6', '字'.repeat(30))
    useRoomEntries.setState({ entries: { '6': { ...session, danmakuLimit: { maxLength: 20, source: 'fallback' } } } })
    await sendDanmakuDraft('6')
    expect(send).toHaveBeenCalledTimes(1)
    expect(useDanmakuDrafts.getState().drafts['6'].text).toHaveLength(30)
    expect(useDanmakuDrafts.getState().drafts['6'].error).toContain('20字')
    expect(send.mock.calls[0][0]).not.toHaveProperty('maxLength')
  })
})
