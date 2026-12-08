import { afterEach, describe, expect, it } from 'vitest'
import { commentPreferencesSchema, defaultCommentPreferences, resolveCommentPreferences } from '../src/shared/danmaku-preferences'
import { workspaceSchema } from '../src/shared/contracts'
import { newTile } from '../src/shared/layout'
import { useBoard } from '../src/renderer/src/store'

afterEach(() => useBoard.setState({ rooms: [], paused: {}, loaded: false, danmakuStyle: 'comments' }))
describe('评论样式和偏好持久化契约', () => {
  it('兼容旧工作区，默认评论列表/外置，保留原有未固定/15秒/85%背景/14px设置', () => {
    expect(useBoard.getState().danmakuStyle).toBe('comments')
    const workspace = workspaceSchema.parse({ version: 1, rooms: [newTile('6', 0, 1000)] })
    expect(workspace.danmakuStyle ?? 'comments').toBe('comments')
    expect(workspaceSchema.parse({ ...workspace, danmakuStyle: 'overlay' }).danmakuStyle).toBe('overlay')
    expect(workspace.rooms[0].commentPreferences).toBeUndefined()
    expect(resolveCommentPreferences()).toEqual({ pinned: false, placement: 'outside', hideAfter: 15, opacity: 85, fontSize: 14 })
    expect(resolveCommentPreferences({ pinned: true, opacity: 50 }).placement).toBe('outside')
    expect(resolveCommentPreferences({ pinned: true }).hideAfter).toBe(15)
    expect(Object.isFrozen(defaultCommentPreferences)).toBe(true)
  })
  it('1~60秒、0~100%背景及10~28px字号有界，不允许无穷大或小数', () => {
    for (const value of [0, -1, 61, NaN, Infinity, 1.5]) expect(commentPreferencesSchema.safeParse({ hideAfter: value }).success).toBe(false)
    for (const value of [-1, 101, NaN]) expect(commentPreferencesSchema.safeParse({ opacity: value }).success).toBe(false)
    for (const value of [9, 29, Infinity]) expect(commentPreferencesSchema.safeParse({ fontSize: value }).success).toBe(false)
    expect(commentPreferencesSchema.parse({ hideAfter: 1, opacity: 0, fontSize: 10 })).toEqual({ pinned: false, placement: 'outside', hideAfter: 1, opacity: 0, fontSize: 10 })
    expect(resolveCommentPreferences({ hideAfter: 1 }).hideAfter).toBe(1)
    expect(resolveCommentPreferences({ hideAfter: 5 }).hideAfter).toBe(5)
    expect(resolveCommentPreferences({ hideAfter: 60 }).hideAfter).toBe(60)
    expect(resolveCommentPreferences({ hideAfter: 100 })).toEqual(defaultCommentPreferences)
  })
  it('样式为全局，外观按卡片保存；不保留正文、用户名或任意CSS，暂停保持不变', () => {
    const parsed = workspaceSchema.parse({ version: 1, danmakuStyle: 'comments', rooms: [
      { ...newTile('6', 0, 1000), commentPreferences: { pinned: true, placement: 'inside', hideAfter: 60, opacity: 0, fontSize: 28 }, username: '不应保存', messages: ['不保存'] },
      { ...newTile('7', 1, 1000), commentPreferences: { hideAfter: 1, css: 'position:fixed' } }
    ], paused: { '6': true, '7': false } })
    expect(parsed.danmakuStyle).toBe('comments')
    expect(parsed.rooms[0].commentPreferences).toEqual({ pinned: true, placement: 'inside', hideAfter: 60, opacity: 0, fontSize: 28 })
    expect(commentPreferencesSchema.safeParse({ placement: 'floating' }).success).toBe(false)
    expect(parsed.rooms[1].commentPreferences).toEqual({ ...defaultCommentPreferences, hideAfter: 1 })
    expect(workspaceSchema.parse(JSON.parse(JSON.stringify(parsed))).rooms[1].commentPreferences?.hideAfter).toBe(1)
    expect(JSON.stringify(parsed)).not.toMatch(/不应保存|不保存|position:fixed|username|messages/)
    expect(parsed.paused).toEqual({ '6': true, '7': false })
    expect(workspaceSchema.safeParse({ ...parsed, danmakuStyle: 'other' }).success).toBe(false)
  })
  it('切换样式只修改偏好，不触碰视频、暂停、媒体或账号状态', () => {
    useBoard.setState({ rooms: [newTile('6', 0, 1000)], paused: { '6': true }, loaded: true, danmakuStyle: 'overlay' })
    const before = useBoard.getState()
    before.setDanmakuStyle('comments')
    const after = useBoard.getState()
    expect(after.danmakuStyle).toBe('comments')
    expect(after.rooms).toBe(before.rooms); expect(after.paused).toBe(before.paused); expect(after.playback).toBe(before.playback)
    expect(() => after.setDanmakuStyle('invalid' as 'overlay')).toThrow()
    expect(useBoard.getState().danmakuStyle).toBe('comments')
  })
})
