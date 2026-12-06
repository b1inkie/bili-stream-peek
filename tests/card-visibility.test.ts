import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { mkdtemp, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { useBoard } from '../src/renderer/src/store'
import { newTile } from '../src/shared/layout'
import { normalizeVisibleLayout, visibleCards } from '../src/shared/card-visibility'
import { restorePauseState } from '../src/shared/playback-state'
import { layoutBounds, validLayout } from '../src/shared/collision-layout'
import { workspaceSchema } from '../src/shared/contracts'
import { WorkspaceStore } from '../src/main/storage'

const rooms = ['6', '7', '8'].map((id, index) => ({ ...newTile(id, index, 1200), anchor: `主播${id}` }))
function reset() { useBoard.setState({ rooms: [], paused: {}, playback: {}, liveStatuses: {}, checkingStatus: {}, loaded: false, avoidOverlap: false, arrangementGap: 8, geometryGesture: null, geometryPreview: null, viewport: { width: 1200, height: 700 } }) }
beforeEach(reset); afterEach(reset)
function setup() {
  useBoard.setState({ rooms, paused: { '6': false, '7': true, '8': true }, playback: { '6': { phase: 'playing', quality: '原画' } }, liveStatuses: { '6': { state: 'live', checkedAt: 1 } }, loaded: true })
}
describe('卡片收起与直播间删除分离', () => {
  it('收起保留房间及排序和几何，置为暂停并从画布移除，不再接纳晚到播放状态', () => {
    setup()
    const before = useBoard.getState()
    useBoard.getState().closeCard('6')
    const after = useBoard.getState()
    expect(after.rooms.map(room => room.id)).toEqual(['6', '7', '8'])
    expect(after.rooms[0]).toEqual({ ...rooms[0], cardClosed: true })
    expect(after.rooms[1]).toBe(rooms[1])
    expect(visibleCards(after.rooms).map(room => room.id)).toEqual(['7', '8'])
    expect(after.paused).toEqual({ '6': true, '7': true, '8': true })
    expect(after.playback['6']).toMatchObject({ phase: 'paused', quality: '原画' })
    expect(after.liveStatuses).toBe(before.liveStatuses)
    after.setPlayback('6', { phase: 'playing' })
    expect(useBoard.getState()).toBe(after)
    after.closeCard('6'); after.closeCard('deleted')
    expect(useBoard.getState()).toBe(after)
  })
  it('点击条目重开卡片只恢复可见性，保持暂停且不取流，不影响其他房间', () => {
    setup(); useBoard.getState().closeCard('6')
    const before = useBoard.getState()
    useBoard.getState().openCard('6')
    const after = useBoard.getState()
    expect(after.rooms[0]).toEqual({ ...rooms[0], cardClosed: false })
    expect(after.rooms[1]).toBe(before.rooms[1])
    expect(after.paused['6']).toBe(true)
    expect(after.playback).toBe(before.playback)
    expect(after.liveStatuses).toBe(before.liveStatuses)
    after.openCard('deleted'); after.openCard('7')
    expect(useBoard.getState()).toBe(after)
  })
  it('全部播放、Space、排列和窗口尺寸变化都不重新打开或播放已收起的卡片', () => {
    setup(); useBoard.getState().closeCard('6')
    const closed = useBoard.getState().rooms[0]
    const afterClose = useBoard.getState()
    afterClose.togglePlayback('6'); afterClose.pause('6', false)
    expect(useBoard.getState()).toBe(afterClose)
    afterClose.pauseAll(false)
    expect(useBoard.getState().paused).toEqual({ '6': true, '7': false, '8': false })
    useBoard.getState().arrange(1200, 0)
    expect(useBoard.getState().rooms[0]).toBe(closed)
    useBoard.getState().setAvoidOverlap(true)
    expect(useBoard.getState().rooms[0]).toBe(closed)
    useBoard.getState().setViewport({ width: 700, height: 600 })
    expect(useBoard.getState().rooms[0]).toBe(closed)
    expect(useBoard.getState().beginGeometry('6', 'drag')).toBe(false)
  })
  it('避免重叠只考虑可见卡片，收起的几何不参与推挤；重开找空位不移动原有卡片', () => {
    const closed = { ...rooms[0], cardClosed: true }
    const other = { ...rooms[1], x: closed.x, y: closed.y }
    const all = [closed, other]
    const normalized = normalizeVisibleLayout(all, { width: 1200, height: 700 }, 8)
    expect(normalized.rooms).toBe(all)
    expect(normalized.arranged).toBe(false)
    useBoard.setState({ rooms: all, paused: { '6': true, '7': true }, loaded: true, avoidOverlap: true })
    useBoard.getState().openCard('6')
    const reopened = useBoard.getState()
    expect(reopened.rooms[1]).toBe(other)
    expect(validLayout(visibleCards(reopened.rooms), layoutBounds(visibleCards(reopened.rooms), reopened.viewport))).toBe(true)
    expect(reopened.paused).toEqual({ '6': true, '7': true })
    reopened.closeCard('6')
    const hidden = useBoard.getState().rooms[0]
    useBoard.getState().add('9', 1200, 'preview')
    expect(useBoard.getState().rooms[0]).toBe(hidden)
    expect(validLayout(visibleCards(useBoard.getState().rooms), layoutBounds(visibleCards(useBoard.getState().rooms), reopened.viewport))).toBe(true)
  })
  it('红色删除操作真正清除直播间、暂停/播放/开播与查询状态，其他房间保持', () => {
    setup(); useBoard.getState().closeCard('6'); useBoard.getState().setCheckingStatus('6', true)
    const remaining = useBoard.getState().rooms[1]
    useBoard.getState().remove('6')
    const after = useBoard.getState()
    expect(after.rooms.map(room => room.id)).toEqual(['7', '8'])
    expect(after.rooms[0]).toBe(remaining)
    for (const state of [after.paused, after.playback, after.liveStatuses, after.checkingStatus]) expect(state['6']).toBeUndefined()
    after.openCard('6'); expect(useBoard.getState()).toBe(after)
  })
  it('收起状态保存重开后仍不渲染，覆盖错误的播放记录；旧布局卡片仍可见', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'peek-card-visibility-'))
    try {
      const file = join(directory, 'workspace.json')
      const closed = { ...rooms[0], cardClosed: true }
      await new WorkspaceStore(file).save({ version: 1, rooms: [closed, rooms[1]], paused: { '6': false, '7': true } })
      const saved = await new WorkspaceStore(file).load()
      expect(saved.rooms[0]).toEqual(closed)
      expect(visibleCards(saved.rooms).map(room => room.id)).toEqual(['7'])
      expect(restorePauseState(saved.rooms, saved.paused, { '6': false })).toEqual({ '6': true, '7': true })
      expect(workspaceSchema.parse({ version: 1, rooms }).rooms.every(room => !room.cardClosed)).toBe(true)
      expect(workspaceSchema.safeParse({ version: 1, rooms: [{ ...rooms[0], cardClosed: 'true' }] }).success).toBe(false)
    } finally { await rm(directory, { recursive: true }) }
  })
})
