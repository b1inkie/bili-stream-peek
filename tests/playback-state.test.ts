import { describe, expect, it } from 'vitest'
import { workspaceSchema } from '../src/shared/contracts'
import { newTile } from '../src/shared/layout'
import { restorePauseState, shouldKeepControlsVisible } from '../src/shared/playback-state'
import { useBoard } from '../src/renderer/src/store'

const rooms = [newTile('6', 0, 1000), newTile('7', 1, 1000)]
describe('不可播放时常显控件', () => {
  it('暂停、连接/缓冲和播放失败不依赖焦点，均保留控件', () => {
    for (const phase of ['paused', 'loading', 'error'] as const) {
      expect(shouldKeepControlsVisible(phase, false, true)).toBe(true)
      expect(shouldKeepControlsVisible(phase, true, true)).toBe(true)
    }
  })
  it('仅正常播放且启用聚焦显示时才允许隐藏', () => {
    expect(shouldKeepControlsVisible('playing', false, true)).toBe(false)
    expect(shouldKeepControlsVisible('playing', false, false)).toBe(true)
    expect(shouldKeepControlsVisible('playing', true, true)).toBe(true)
  })
})
describe('暂停意图恢复', () => {
  it('启动时所有房间均暂停，即使上次保存为播放；不更改房间、声音或弹幕设置', () => {
    const saved = workspaceSchema.parse({ version: 1, rooms: [{ ...rooms[0], muted: false, danmakuEnabled: true }, { ...rooms[1], cardClosed: true }], paused: { '6': false, '7': false } })
    const before = JSON.stringify(saved)
    expect(restorePauseState(saved.rooms)).toEqual({ '6': true, '7': true })
    expect(JSON.stringify(saved)).toBe(before)
  })
  it('旧布局缺少播放记录时同样暂停，只包含仍在列表的房间', () => {
    expect(restorePauseState(rooms)).toEqual({ '6': true, '7': true })
    expect(restorePauseState([])).toEqual({})
  })
  it('每次整页刷新重新构造的暂停映射不采纳上一次运行的播放意图', () => {
    const beforeRefresh = restorePauseState(rooms)
    beforeRefresh['6'] = false
    const afterRefresh = restorePauseState(rooms)
    expect(afterRefresh).toEqual({ '6': true, '7': true })
    expect(beforeRefresh).toEqual({ '6': false, '7': true })
  })
  it('普通界面更新与自动排列不改变暂停，显式播放才解除暂停', () => {
    useBoard.setState({ rooms, paused: {}, playback: {}, loaded: true })
    try {
      useBoard.getState().pause('6', true)
      useBoard.getState().update('6', { title: '标题', muted: false, quality: 'high' })
      useBoard.getState().arrange(1200)
      expect(useBoard.getState().paused['6']).toBe(true)
      useBoard.getState().pauseAll(true)
      expect(useBoard.getState().paused).toEqual({ '6': true, '7': true })
      useBoard.getState().pause('6', false)
      expect(useBoard.getState().paused).toEqual({ '6': false, '7': true })
    } finally { useBoard.setState({ rooms: [], paused: {}, playback: {}, loaded: false }) }
  })
  it('控件显示偏好不改变房间、暂停意图和播放状态', () => {
    useBoard.setState({ rooms, paused: { '6': true, '7': true }, playback: {}, loaded: true, controlsOnFocus: true })
    try {
      const before = useBoard.getState()
      useBoard.getState().setControlsOnFocus(false)
      expect(useBoard.getState().controlsOnFocus).toBe(false)
      expect(useBoard.getState().rooms).toBe(before.rooms)
      expect(useBoard.getState().paused).toBe(before.paused)
      expect(useBoard.getState().playback).toBe(before.playback)
      useBoard.getState().setControlsOnFocus(true)
      expect(useBoard.getState().controlsOnFocus).toBe(true)
      expect(useBoard.getState().paused).toEqual({ '6': true, '7': true })
    } finally { useBoard.setState({ rooms: [], paused: {}, playback: {}, loaded: false, controlsOnFocus: true }) }
  })
})
