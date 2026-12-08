import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { newTile } from '../src/shared/layout'
import type { ReactElement } from 'react'
import { IconButton } from '../src/renderer/src/ui'
import { VolumeControl } from '../src/renderer/src/VolumeControl'
import { RoomEntryControl } from '../src/renderer/src/RoomEntryControl'
import { DanmakuControl } from '../src/renderer/src/DanmakuControl'
import { restorePauseState } from '../src/shared/playback-state'
import { AudienceControl } from '../src/renderer/src/AudienceControl'

const test = vi.hoisted(() => ({
  effects: [] as { callback: () => void | (() => void); deps?: unknown[] }[],
  states: [] as { initial: unknown; setter: ReturnType<typeof vi.fn> }[],
  video: null as any, board: null as any, players: [] as any[], createPlayer: vi.fn()
}))
vi.mock('react', async original => ({
  ...await original<typeof import('react')>(),
  useRef: () => ({ current: test.video }),
  useState: (initial: unknown) => { const setter = vi.fn(); test.states.push({ initial, setter }); return [initial, setter] },
  useEffect: (callback: () => void | (() => void), deps?: unknown[]) => test.effects.push({ callback, deps })
}))
vi.mock('mpegts.js', () => ({ default: {
  BaseLoader: class {}, Events: { ERROR: 'error', MEDIA_INFO: 'info', METADATA_ARRIVED: 'metadata' },
  getFeatureList: () => ({ mseLivePlayback: true }),
  createPlayer: test.createPlayer
} }))
vi.mock('../src/renderer/src/store', () => ({ useBoard: Object.assign((selector: (state: any) => unknown) => selector(test.board), { getState: () => test.board }) }))
import { LiveTile } from '../src/renderer/src/LiveTile'

const resolveRoom = vi.fn(), releaseStream = vi.fn()
const room = { ...newTile('6', 0, 1000), title: '标题', anchor: '主播' }
beforeEach(() => {
  test.effects = []; test.states = []; test.players = []
  resolveRoom.mockReset(); releaseStream.mockReset(); test.createPlayer.mockReset()
  vi.stubGlobal('window', { peek: { resolveRoom, releaseStream } })
  test.video = { pause: vi.fn(), load: vi.fn(), removeAttribute: vi.fn(), addEventListener: vi.fn(), removeEventListener: vi.fn(), muted: true, volume: 0.5 }
  test.board = { paused: {}, controlsOnFocus: true, update: vi.fn(), soloAudio: vi.fn(), remove: vi.fn(), closeCard: vi.fn(), pause: vi.fn(), setLiveStatus: vi.fn(), setPlayback: vi.fn() }
  resolveRoom.mockResolvedValue({ ok: true, data: { token: 'media-test', url: 'bili-media://stream/media-test', roomId: '6', quality: '原画', currentQn: 10000, availableQualities: [{ qn: 10000, label: '原画' }], title: '标题', anchor: '主播' } })
  test.createPlayer.mockImplementation(() => {
    const events = new Map<string, (value: unknown) => void>()
    const player = { events, on: vi.fn((event: string, callback: (value: unknown) => void) => events.set(event, callback)), play: vi.fn(() => Promise.resolve()), pause: vi.fn(), unload: vi.fn(), detachMediaElement: vi.fn(), destroy: vi.fn(), attachMediaElement: vi.fn(), load: vi.fn() }
    test.players.push(player)
    return player
  })
})
afterEach(() => vi.unstubAllGlobals())
function setup() {
  LiveTile({ room, selected: false, zIndex: 10, onFocus: vi.fn() })
  const effect = test.effects.find(effect => effect.deps?.[0] === '6' && effect.deps.length === 4)!
  const setter = test.states[2].setter // phase、取流结果、媒体快照
  return { effect: effect.callback, setter }
}
async function ready() { await vi.waitFor(() => expect(test.players).toHaveLength(1)) }

describe('播放器媒体信息生命周期', () => {
  it('卡片四个操作提示均为50ms，延迟仅传给Tooltip而非DOM按钮', () => {
    const tree = LiveTile({ room, selected: false, zIndex: 10, onFocus: vi.fn() }) as ReactElement<any>
    const descendants = (element: ReactElement<any>): ReactElement<any>[] => [element, ...[element.props.children].flat(Infinity).filter(child => child && typeof child === 'object').flatMap(descendants)]
    const buttons = descendants(tree).filter(element => element.type === IconButton)
    expect(buttons).toHaveLength(4)
    for (const element of buttons) {
      expect(element.props.hintDelayDuration).toBe(50)
      const rendered = IconButton(element.props) as ReactElement<any>
      expect(rendered.props.delayDuration).toBe(50)
      expect(rendered.props.children.props.hintDelayDuration).toBeUndefined()
    }
    expect(resolveRoom).not.toHaveBeenCalled()
    const collapse = buttons.find(button => button.props.hint === '收起卡片')!
    expect(collapse.props.label).toBe('收起卡片 6')
    expect(collapse.props.children.props.size).toBe(15)
    collapse.props.onClick()
    expect(test.board.closeCard).toHaveBeenCalledWith('6')
    expect(test.board.remove).not.toHaveBeenCalled()
  })
  it('暂停键提示说明只停止视频加载、不退出账号进房；播放键保持简洁，点击仍只改变暂停状态', () => {
    const nodes = (element: ReactElement<any>): ReactElement<any>[] => [element, ...[element.props.children].flat(Infinity).filter(child => child && typeof child === 'object').flatMap(nodes)]
    const control = () => nodes(LiveTile({ room, selected: false, zIndex: 10, onFocus: vi.fn() }) as ReactElement<any>).find(element => element.type === IconButton && element.props.label === `${test.board.paused['6'] ? '播放' : '暂停'} 6`)!
    const pause = control()
    const hint = nodes(pause.props.hint)
    expect(hint.find(element => element.props.className === 'tooltip-title')!.props.children).toBe('暂停播放')
    expect(hint.find(element => element.props.className === 'tooltip-description')!.props.children).toBe('已用账号进入直播间时，暂停只停止视频加载，不会退出直播间。不看画面，也能继续“陪”着你喜欢的主播。')
    pause.props.onClick()
    expect(test.board.pause).toHaveBeenCalledExactlyOnceWith('6', true)
    expect(resolveRoom).not.toHaveBeenCalled()
    test.board.paused['6'] = true
    expect(control().props.hint).toBe('播放')
  })
  it('键盘聚焦卡片会设为当前激活目标，不直接播放或请求媒体', () => {
    const activate = vi.fn()
    const tree = LiveTile({ room, selected: false, zIndex: 10, onFocus: activate }) as ReactElement<any>
    const descendants = (element: ReactElement<any>): ReactElement<any>[] => [element, ...[element.props.children].flat(Infinity).filter(child => child && typeof child === 'object').flatMap(descendants)]
    const surface = descendants(tree).find(element => element.props.className === 'video-surface')!
    expect(surface.props.tabIndex).toBe(0)
    expect(surface.props.onFocus).toBe(activate)
    surface.props.onFocus()
    expect(activate).toHaveBeenCalledTimes(1)
    expect(resolveRoom).not.toHaveBeenCalled()
    expect(test.board.pause).not.toHaveBeenCalled()
  })
  it('避免重叠模式使用捕获式拖动和8个缩放手柄，几何变化不加入播放effect依赖', () => {
    test.board.avoidOverlap = true
    test.board.geometryGesture = { id: '6' }
    const tree = LiveTile({ room, selected: false, zIndex: 10, onFocus: vi.fn() }) as ReactElement<any>
    const nodes = (element: ReactElement<any>): ReactElement<any>[] => [element, ...[element.props.children].flat(Infinity).filter(child => child && typeof child === 'object').flatMap(nodes)]
    expect(tree.props.disableDragging).toBe(true)
    expect(tree.props.enableResizing).toBe(false)
    expect(tree.props.className).toContain('controls-always')
    expect(nodes(tree).filter(element => element.props.className?.startsWith('tile-resize-handle '))).toHaveLength(8)
    const playing = test.effects.find(effect => effect.deps?.[0] === '6' && effect.deps.length === 4)!
    expect(playing.deps).toEqual(['6', room.quality, false, 0])
    expect(resolveRoom).not.toHaveBeenCalled()
    expect(test.board.pause).not.toHaveBeenCalled()
  })
  it('订阅当前流真实媒体信息，绑定实际 qn，暂停/失效后的旧回调不能回写', async () => {
    const { effect, setter } = setup()
    const cleanup = effect()!
    try {
      await ready()
      expect(setter).toHaveBeenCalledWith(null)
      const player = test.players[0]
      player.events.get('metadata')({ width: 1920, height: 1080, framerate: 60, videodatarate: 6000 })
      expect(setter).toHaveBeenLastCalledWith({ qn: 10000, data: { width: 1920, height: 1080, fps: 60, videoKbps: 6000 } })
      const count = setter.mock.calls.length
      player.events.get('info')({ width: 1920, height: 1080, fps: 23.976, videoDataRate: 6000 })
      expect(setter).toHaveBeenCalledTimes(count)
      cleanup()
      player.events.get('metadata')({ videodatarate: 800 })
      expect(setter).toHaveBeenCalledTimes(count)
      expect(releaseStream).toHaveBeenCalledWith('media-test')
      expect(player.pause).toHaveBeenCalled()
      expect(player.unload).toHaveBeenCalled()
      expect(player.detachMediaElement).toHaveBeenCalled()
      expect(player.destroy).toHaveBeenCalled()
      expect(test.video.removeAttribute).toHaveBeenCalledWith('src')
      expect(test.video.load).toHaveBeenCalled()
    } finally { cleanup() }
  })
  it('声音首项接到原子的soloAudio，独立于静音切换和播放/取流effect', () => {
    test.board.paused['6'] = true
    const tree = LiveTile({ room: { ...room, muted: false }, selected: false, zIndex: 10, onFocus: vi.fn() }) as ReactElement<any>
    const nodes = (element: ReactElement<any>): ReactElement<any>[] => [element, ...[element.props.children].flat(Infinity).filter(child => child && typeof child === 'object').flatMap(nodes)]
    const control = nodes(tree).find(element => element.type === VolumeControl)!
    control.props.onSolo()
    expect(test.board.soloAudio).toHaveBeenCalledExactlyOnceWith('6')
    expect(test.board.update).not.toHaveBeenCalled()
    expect(test.board.pause).not.toHaveBeenCalled()
    expect(resolveRoom).not.toHaveBeenCalled()
    const playback = test.effects.find(effect => effect.deps?.[0] === '6' && effect.deps.length === 4)!
    expect(playback.deps).toEqual(['6', room.quality, true, 0])
    const cleanup = playback.callback()!
    expect(resolveRoom).not.toHaveBeenCalled()
    cleanup()
  })
  it('进房按钮紧接声音按钮右侧，只接收播放展示状态，不给它传播放器回调', () => {
    const tree = LiveTile({ room, selected: false, zIndex: 10, onFocus: vi.fn() }) as ReactElement<any>
    const nodes = (element: ReactElement<any>): ReactElement<any>[] => [element, ...[element.props.children].flat(Infinity).filter(child => child && typeof child === 'object').flatMap(nodes)]
    const footer = nodes(tree).find(element => element.props['aria-label'] === '播放控制')!
    expect(footer.props.children[1].type).toBe(VolumeControl)
    expect(footer.props.children[2].type).toBe(RoomEntryControl)
    expect(footer.props.children[2].props).toEqual({ roomId: '6', paused: false, playbackPhase: 'loading' })
    expect(resolveRoom).not.toHaveBeenCalled()
    expect(test.board.pause).not.toHaveBeenCalled()
  })
  it('游客弹幕默认关闭，开关只更新偏好，不唤醒暂停的视频或改变进房状态', () => {
    test.board.paused['6'] = true
    const tree = LiveTile({ room, selected: false, zIndex: 10, onFocus: vi.fn() }) as ReactElement<any>
    const nodes = (element: ReactElement<any>): ReactElement<any>[] => [element, ...[element.props.children].flat(Infinity).filter(child => child && typeof child === 'object').flatMap(nodes)]
    const control = nodes(tree).find(element => element.type === DanmakuControl)!
    expect(control.props).toMatchObject({ roomId: '6', enabled: false, paused: true, surface: null })
    control.props.onToggle()
    expect(test.board.update).toHaveBeenCalledExactlyOnceWith('6', { danmakuEnabled: true })
    expect(test.board.pause).not.toHaveBeenCalled()
    expect(resolveRoom).not.toHaveBeenCalled()
    expect(test.board.paused['6']).toBe(true)
  })
  it('观众按钮放在底部弹幕操作右侧，只有房间展示参数，不连接播放器或改动暂停/账号状态', () => {
    test.board.paused['6'] = true
    const tree = LiveTile({ room, selected: false, zIndex: 10, onFocus: vi.fn() }) as ReactElement<any>
    const nodes = (element: ReactElement<any>): ReactElement<any>[] => [element, ...[element.props.children].flat(Infinity).filter(child => child && typeof child === 'object').flatMap(nodes)]
    const footer = nodes(tree).find(element => element.props['aria-label'] === '播放控制')!
    expect(footer.props.children[3].type).toBe(DanmakuControl)
    expect(footer.props.children[4].type).toBe(AudienceControl)
    expect(footer.props.children[4].props).toEqual({ roomId: '6', roomName: '主播' })
    expect(resolveRoom).not.toHaveBeenCalled()
    expect(test.board.pause).not.toHaveBeenCalled()
    expect(test.board.update).not.toHaveBeenCalled()
  })
  it('评论样式及每卡外观只传给弹幕控件，调节时不修改播放/进房、卡片几何或其他外观字段', () => {
    test.board.danmakuStyle = 'comments'
    test.board.paused['6'] = true
    const commentPreferences = { pinned: true, placement: 'inside' as const, hideAfter: 60, opacity: 45, fontSize: 20 }
    const tree = LiveTile({ room: { ...room, commentPreferences }, selected: false, zIndex: 10, onFocus: vi.fn() }) as ReactElement<any>
    const nodes = (element: ReactElement<any>): ReactElement<any>[] => [element, ...[element.props.children].flat(Infinity).filter(child => child && typeof child === 'object').flatMap(nodes)]
    const control = nodes(tree).find(element => element.type === DanmakuControl)!
    expect(control.props).toMatchObject({ style: 'comments', paused: true, commentPreferences })
    expect(tree.props.cancel).toContain('.comment-panel') // 面板正文/标题交互不启动卡片拖动。
    control.props.onCommentPreferences({ placement: 'outside' })
    expect(test.board.update).toHaveBeenLastCalledWith('6', { commentPreferences: { ...commentPreferences, placement: 'outside' } })
    test.board.update.mockClear()
    control.props.onCommentPreferences({ opacity: 10 })
    expect(test.board.update).toHaveBeenCalledExactlyOnceWith('6', { commentPreferences: { ...commentPreferences, opacity: 10 } })
    expect(test.board.pause).not.toHaveBeenCalled()
    expect(resolveRoom).not.toHaveBeenCalled()
    const playback = test.effects.find(effect => effect.deps?.[0] === '6' && effect.deps.length === 4)!
    expect(playback.deps).toEqual(['6', room.quality, true, 0])
  })
  it('从旧播放记录启动恢复的卡片不取流、不创建播放器，已开启弹幕也以暂停状态挂载', () => {
    const savedRoom = { ...room, muted: false, danmakuEnabled: true }
    test.board.paused = restorePauseState([savedRoom])
    const tree = LiveTile({ room: savedRoom, selected: false, zIndex: 10, onFocus: vi.fn() }) as ReactElement<any>
    const nodes = (element: ReactElement<any>): ReactElement<any>[] => [element, ...[element.props.children].flat(Infinity).filter(child => child && typeof child === 'object').flatMap(nodes)]
    const danmaku = nodes(tree).find(element => element.type === DanmakuControl)!
    expect(danmaku.props).toMatchObject({ enabled: true, paused: true })
    expect(nodes(tree).find(element => element.type === IconButton && element.props.label === '播放 6')).toBeDefined()
    const playback = test.effects.find(effect => effect.deps?.[0] === '6' && effect.deps.length === 4)!
    const cleanup = playback.callback()!
    expect(resolveRoom).not.toHaveBeenCalled()
    expect(test.createPlayer).not.toHaveBeenCalled()
    expect(test.board.pause).not.toHaveBeenCalled()
    cleanup()
  })
  it('已暂停房间不会重新取流或清掉上次媒体快照，浮层打开不属于播放依赖', () => {
    test.board.paused['6'] = true
    const { effect, setter } = setup()
    const cleanup = effect()!
    expect(resolveRoom).not.toHaveBeenCalled()
    expect(test.createPlayer).not.toHaveBeenCalled()
    expect(setter).not.toHaveBeenCalled()
    cleanup()
  })
  it('新播放/切档先清除上一流信息，失败后保持已收到快照但忽略晚到事件', async () => {
    const { effect, setter } = setup()
    const cleanup = effect()!
    try {
      await ready()
      const player = test.players[0]
      expect(setter.mock.calls[0]).toEqual([null])
      player.events.get('metadata')({ videodatarate: 1250 })
      expect(setter).toHaveBeenLastCalledWith({ qn: 10000, data: { videoKbps: 1250 } })
      player.events.get('error')('NetworkError')
      const count = setter.mock.calls.length
      expect(setter).toHaveBeenLastCalledWith({ qn: 10000, data: { videoKbps: 1250 } })
      player.events.get('info')({ videoDataRate: 9000 })
      expect(setter).toHaveBeenCalledTimes(count)
    } finally { cleanup() }
  })
})
