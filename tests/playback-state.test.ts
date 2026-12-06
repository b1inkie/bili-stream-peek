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
  it('保存每路暂停状态，恢复时不把暂停改为播放', () => {
    const saved = workspaceSchema.parse({ version: 1, rooms, paused: { '6': true, '7': false } })
    expect(restorePauseState(saved.rooms, saved.paused)).toEqual({ '6': true, '7': false })
  })
  it('旧布局缺少意图时安全暂停，忽略已移除的房间', () => {
    expect(restorePauseState(rooms)).toEqual({ '6': true, '7': true })
    expect(restorePauseState(rooms, { '6': true, '99': false })).toEqual({ '6': true, '7': true })
  })
  it('页面刷新前的最新意图优先于磁盘快照，保留显式 false', () => {
    expect(restorePauseState(rooms, { '6': false, '7': true }, { '6': true, '7': false })).toEqual({ '6': true, '7': false })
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
