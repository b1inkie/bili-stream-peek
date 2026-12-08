import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useBoard } from '../src/renderer/src/store'
import { newTile } from '../src/shared/layout'
import { workspaceSchema } from '../src/shared/contracts'

const rooms = ['6', '7', '8', '9'].map((id, index) => ({ ...newTile(id, index, 1200), muted: index === 0 || index === 2, volume: [0.35, 0.8, 0, 0.6][index], cardClosed: index === 3 }))
function reset() {
  useBoard.setState({ rooms: [], paused: {}, playback: {}, liveStatuses: {}, checkingStatus: {}, loaded: false, avoidOverlap: false, geometryGesture: null, geometryPreview: null })
}
beforeEach(reset); afterEach(reset)
function setup(muted = true) {
  useBoard.setState({ rooms: [{ ...rooms[0], muted }, ...rooms.slice(1)], paused: { '6': true, '7': false, '8': true, '9': true }, playback: { '6': { phase: 'paused' }, '7': { phase: 'playing' } }, loaded: true })
}

describe('仅此直播间有声', () => {
  it('当前静音时开启，其他所有房间静音，包括收起的房间；音量、顺序和几何不变', () => {
    setup()
    const before = useBoard.getState()
    const changes = vi.fn()
    const unsubscribe = useBoard.subscribe(changes)
    try { before.soloAudio('6') } finally { unsubscribe() }
    const after = useBoard.getState()
    expect(changes).toHaveBeenCalledTimes(1) // 一次原子更新，不能先开当前再逐个关闭其他房间。
    expect(after.rooms.map(room => room.muted)).toEqual([false, true, true, true])
    expect(after.rooms.map(({ muted: _muted, ...room }) => room)).toEqual(before.rooms.map(({ muted: _muted, ...room }) => room))
    expect(after.rooms[2]).toBe(before.rooms[2])
    expect(after.rooms[3].cardClosed).toBe(true)
  })
  it('当前已经开声时不切换、不重建当前房间，只静音其他房间；重复执行完全不动', () => {
    setup(false)
    const current = useBoard.getState().rooms[0]
    useBoard.getState().soloAudio('6')
    const after = useBoard.getState()
    expect(after.rooms[0]).toBe(current)
    expect(after.rooms.map(room => room.muted)).toEqual([false, true, true, true])
    after.soloAudio('6')
    expect(useBoard.getState()).toBe(after)
  })
  it('切换仅听的房间也只改变静音，不修改暂停、播放信息、几何预览或音量', () => {
    setup()
    const before = useBoard.getState()
    before.soloAudio('6')
    useBoard.getState().soloAudio('7')
    const after = useBoard.getState()
    expect(after.rooms.map(room => room.muted)).toEqual([true, false, true, true])
    expect(after.paused).toBe(before.paused)
    expect(after.playback).toBe(before.playback)
    expect(after.liveStatuses).toBe(before.liveStatuses)
    expect(after.geometryGesture).toBe(before.geometryGesture)
    expect(after.geometryPreview).toBe(before.geometryPreview)
    expect(after.rooms.map(room => room.volume)).toEqual(before.rooms.map(room => room.volume))
  })
  it('不存在或已收起的目标不静音全部房间、不重开卡片', () => {
    setup()
    const before = useBoard.getState()
    before.soloAudio('missing'); before.soloAudio('9')
    expect(useBoard.getState()).toBe(before)
  })
  it('声音结果可按既有工作区契约保存，不改变暂停意图，零音量不被擅自提高', () => {
    setup()
    useBoard.getState().soloAudio('8')
    const state = useBoard.getState()
    const restored = workspaceSchema.parse(JSON.parse(JSON.stringify({ version: 1, rooms: state.rooms, paused: state.paused })))
    expect(restored.rooms.map(room => room.muted)).toEqual([true, true, false, true])
    expect(restored.rooms[2].volume).toBe(0)
    expect(restored.paused).toEqual({ '6': true, '7': false, '8': true, '9': true })
  })
})
