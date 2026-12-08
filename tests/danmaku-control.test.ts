import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { ReactElement } from 'react'

const hooks = vi.hoisted(() => ({ values: [] as any[], refs: [] as { current: any }[], refIndex: 0, index: 0, effects: [] as (() => void | (() => void))[], deps: [] as (unknown[] | undefined)[], resize: undefined as undefined | (() => void), disconnect: vi.fn() }))
vi.mock('react', async original => ({ ...await original<typeof import('react')>(),
  useState: (initial: unknown) => { const index = hooks.index++; if (!(index in hooks.values)) hooks.values[index] = initial; return [hooks.values[index], (value: any) => { hooks.values[index] = typeof value === 'function' ? value(hooks.values[index]) : value }] },
  useRef: (current: unknown) => { const index = hooks.refIndex++; hooks.refs[index] ||= { current }; return hooks.refs[index] },
  useEffect: (effect: () => void | (() => void), deps?: unknown[]) => { hooks.effects.push(effect); hooks.deps.push(deps) }
}))
vi.mock('react-dom', () => ({ createPortal: (content: unknown) => content }))
const entry = vi.hoisted(() => ({ entered: false }))
vi.mock('../src/renderer/src/room-entry-state', () => ({ useRoomEntries: (selector: (state: unknown) => unknown) => selector({ entries: entry.entered ? { '6': { phase: 'entered' } } : {} }) }))
const sendingState = vi.hoisted(() => ({ sending: false }))
vi.mock('../src/renderer/src/danmaku-drafts', () => ({ useDanmakuDrafts: (selector: (state: unknown) => unknown) => selector({ drafts: { '6': { sending: sendingState.sending } } }) }))
import { DanmakuControl } from '../src/renderer/src/DanmakuControl'
import { IconButton } from '../src/renderer/src/ui'
import { CommentPanel } from '../src/renderer/src/CommentPanel'
import { DanmakuComposer } from '../src/renderer/src/DanmakuComposer'
const api = { start: vi.fn(), read: vi.fn(), stop: vi.fn(), history: vi.fn() }
const subscription = 'ad5e43ec-535a-4971-877f-1b4c0a737727'
const surface = { clientWidth: 400, clientHeight: 260, parentElement: {} } as HTMLElement
const onToggle = vi.fn()
const cleanups: (() => void)[] = []
type Element = ReactElement<any>
const nodes = (element: Element): Element[] => [element, ...[element.props.children].flat(Infinity).filter(child => child && typeof child === 'object').flatMap(nodes)]
function render(patch: Partial<Parameters<typeof DanmakuControl>[0]> = {}) {
  hooks.index = 0; hooks.refIndex = 0; hooks.effects = []; hooks.deps = []
  const elements = nodes(DanmakuControl({ roomId: '6', enabled: true, paused: false, surface, onToggle, style: 'overlay', ...patch }) as Element)
  return { button: elements.find(element => element.type === IconButton && element.props.className?.includes('danmaku-trigger'))!.props,
    send: elements.find(element => element.type === IconButton && element.props.className === 'danmaku-send-trigger')!.props,
    composer: elements.find(element => element.type === DanmakuComposer)?.props,
    flights: elements.filter(element => element.props.className === 'danmaku-flight').map(element => element.props), panel: elements.find(element => element.type === CommentPanel)?.props, effect: hooks.effects[0] }
}
function mount(patch: Partial<Parameters<typeof DanmakuControl>[0]> = {}) { const result = render(patch); const cleanup = result.effect(); if (cleanup) cleanups.push(cleanup); return result }
async function turns() { for (let i = 0; i < 20; i++) await Promise.resolve() }
beforeEach(() => {
  vi.useFakeTimers(); hooks.values = []; hooks.refs = []; hooks.refIndex = 0; hooks.index = 0; hooks.effects = []; hooks.deps = []; hooks.disconnect.mockReset(); onToggle.mockReset()
  entry.entered = false
  sendingState.sending = false
  for (const fn of Object.values(api)) fn.mockReset()
  api.start.mockResolvedValue({ ok: true, data: subscription })
  api.read.mockResolvedValue({ ok: true, data: { phase: 'connected', mode: 'guest', revision: 1, messages: [], cursor: 0 } })
  api.stop.mockResolvedValue({ ok: true, data: null })
  api.history.mockResolvedValue({ ok: true, data: { day: '2026-06-01', messages: [], cursor: 0, hasMore: false } })
  vi.stubGlobal('window', { peek: { danmaku: api } })
  vi.stubGlobal('document', { createElement: () => ({ getContext: () => ({ font: '', measureText: (text: string) => ({ width: text.length * 15 }) }) }) })
  vi.stubGlobal('ResizeObserver', class { constructor(callback: () => void) { hooks.resize = callback } observe() {} disconnect() { hooks.disconnect() } })
})
afterEach(() => { cleanups.splice(0).forEach(cleanup => cleanup()); vi.useRealTimers(); vi.unstubAllGlobals() })
describe('统一发弹幕入口', () => {
  it('滚动样式点击后仅打开输入浮层，不自动开启弹幕接收/播放/进房；Esc收起', () => {
    let view = render({ enabled: false, paused: true })
    expect(view.composer).toBeUndefined(); expect(view.send['aria-expanded']).toBe(false)
    view.send.onClick(); view = render({ enabled: false, paused: true })
    expect(view.composer).toMatchObject({ roomId: '6', roomName: '6', focusRequest: 1 })
    expect(view.send['aria-expanded']).toBe(true)
    expect(view.panel).toBeUndefined()
    expect(onToggle).not.toHaveBeenCalled(); expect(api.start).not.toHaveBeenCalled()
    view.composer.onEscape()
    expect(render({ enabled: false, paused: true }).composer).toBeUndefined()
  })
  it('列表样式使用面板底部同一组件，唤回并聚焦而非另开浮层；关闭接收时也可单独发送', () => {
    let view = render({ style: 'comments', enabled: false, roomName: '测试主播' })
    expect(view.panel).toBeUndefined()
    view.send.onClick(); view = render({ style: 'comments', enabled: false, roomName: '测试主播' })
    expect(view.composer).toBeUndefined() // Composer是CommentPanel的slot，不是另一个浮层。
    expect(view.panel.receiving).toBe(false)
    expect(view.panel.composer.type).toBe(DanmakuComposer)
    expect(view.panel.composer.props).toMatchObject({ roomId: '6', roomName: '测试主播', focusRequest: 1 })
    expect(view.panel.reveal).toBeGreaterThan(0)
    expect(onToggle).not.toHaveBeenCalled(); expect(api.start).not.toHaveBeenCalled()
    view.panel.composer.props.onEscape()
    expect(render({ style: 'comments', enabled: false }).panel).toBeUndefined()
    expect(render({ style: 'comments', enabled: true }).panel.composer.type).toBe(DanmakuComposer)
  })
  it('评论面板渐隐后同步收起发送入口状态；再次点击只唤回原面板，不打开第二个输入浮层', () => {
    let view = render({ style: 'comments' })
    view.send.onClick(); view = render({ style: 'comments' })
    expect(view.send['aria-expanded']).toBe(true)
    view.panel.onVisibilityChange(false)
    view = render({ style: 'comments' })
    expect(view.send['aria-expanded']).toBe(false)
    expect(view.panel.composer.type).toBe(DanmakuComposer)
    view.send.onClick(); view = render({ style: 'comments' })
    expect(view.send['aria-expanded']).toBe(true)
    expect(view.composer).toBeUndefined()
    expect(api.start).not.toHaveBeenCalled()
  })
})
describe('卡片游客弹幕开关与生命周期', () => {
  it.each([{ enabled: false }, { paused: true }, { surface: null }])('关闭/暂停/未挂载时不建立任何连接：%j', async patch => {
    const view = mount(patch); await turns()
    expect(api.start).not.toHaveBeenCalled(); expect(api.read).not.toHaveBeenCalled()
    expect(view.flights).toEqual([])
    view.button.onClick()
    expect(onToggle).toHaveBeenCalledTimes(1) // 只通知设置，不调用视频或账号接口。
  })
  it('新收到的表情随消息进入滚动轨道，用共用组件渲染，不另外进房或开启播放', async () => {
    const emote = { text: '[热]', url: 'https://i0.hdslb.com/bfs/live/6df760280b17a6cbac8c1874d357298f982ba4cf.png', width: 20, height: 20 }
    api.read.mockResolvedValueOnce({ ok: true, data: { phase: 'connected', mode: 'guest', revision: 1, cursor: 1, messages: [{ id: 1, text: '[热]', emotes: [emote], color: '#ffffff', receivedAt: Date.now() }] } })
    mount(); await turns()
    const flights = render().flights
    expect(flights).toHaveLength(1)
    expect(flights[0].children[0].props.emote).toEqual(emote)
    expect(api.start).toHaveBeenCalledExactlyOnceWith('6')
    expect(onToggle).not.toHaveBeenCalled()
  })
  it('显式开启后按订阅串行读增量，正文按纯文本渲染，颜色和轨道有界；不改变播放/进房状态', async () => {
    api.read.mockResolvedValueOnce({ ok: true, data: { phase: 'connected', mode: 'guest', revision: 1, cursor: 1, messages: [{ id: 1, text: '<b>正文不是HTML</b>', color: '#ffffff', sentAt: Date.now() - 60000, receivedAt: Date.now() }] } })
    mount(); await turns()
    expect(api.start).toHaveBeenCalledExactlyOnceWith('6')
    expect(api.read).toHaveBeenCalledWith(subscription, 0)
    let view = render()
    expect(view.flights).toHaveLength(1)
    expect(view.flights[0].children).toBe('<b>正文不是HTML</b>')
    expect(view.flights[0].dangerouslySetInnerHTML).toBeUndefined()
    expect(view.flights[0].title).toBeUndefined()
    expect(view.flights[0].tabIndex).toBeUndefined()
    expect(view.flights[0].onPointerEnter).toBeUndefined()
    expect(view.flights[0].style.top).toBe(42)
    expect(view.button['aria-pressed']).toBe(true)
    await vi.advanceTimersByTimeAsync(400)
    expect(api.read).toHaveBeenLastCalledWith(subscription, 1)
    hooks.resize!(); view = render()
    expect(view.flights).toEqual([])
    cleanups.splice(0).forEach(cleanup => cleanup())
    expect(api.stop).toHaveBeenCalledWith(subscription)
    expect(hooks.disconnect).toHaveBeenCalledTimes(1)
    const calls = api.read.mock.calls.length
    await vi.advanceTimersByTimeAsync(2000)
    expect(api.read).toHaveBeenCalledTimes(calls)
  })
  it('暂停/卸载期间晚到start会立刻释放，不开始轮询；读失败停止且提示错误', async () => {
    let finish!: (value: unknown) => void
    api.start.mockImplementationOnce(() => new Promise(resolve => { finish = resolve }))
    mount(); await turns(); cleanups.splice(0).forEach(cleanup => cleanup())
    finish({ ok: true, data: subscription }); await turns()
    expect(api.stop).toHaveBeenCalledWith(subscription)
    expect(api.read).not.toHaveBeenCalled()
    api.read.mockResolvedValueOnce({ ok: false, error: '弹幕断开' })
    mount(); await turns()
    expect(render().button.className).toContain('has-error')
    expect(api.stop).toHaveBeenCalledTimes(2)
    await vi.advanceTimersByTimeAsync(2000)
    expect(api.read).toHaveBeenCalledTimes(1)
  })
  it('内嵌/外置只变同一个portal内的面板样式和偏好，不重新连接/读历史或重置已读评论与发送焦点', async () => {
    const onCommentPreferences = vi.fn()
    api.read.mockResolvedValueOnce({ ok: true, data: { phase: 'connected', mode: 'guest', revision: 1, cursor: 1, messages: [{ id: 1, text: '已读记录', color: '#ffffff', receivedAt: Date.now() }] } })
    const outside = { pinned: true, placement: 'outside' as const, hideAfter: 30, opacity: 60, fontSize: 16 }
    mount({ style: 'comments', commentPreferences: outside, onCommentPreferences }); await turns()
    let view = render({ style: 'comments', commentPreferences: outside, onCommentPreferences })
    view.send.onClick(); view = render({ style: 'comments', commentPreferences: outside, onCommentPreferences })
    const messages = view.panel.messages, focus = view.panel.composer.props.focusRequest, deps = hooks.deps[0]
    view.panel.onPreferences({ placement: 'inside' })
    expect(onCommentPreferences).toHaveBeenCalledExactlyOnceWith({ placement: 'inside' })
    const inside = { ...outside, placement: 'inside' as const }
    view = render({ style: 'comments', commentPreferences: inside, onCommentPreferences })
    expect(view.panel.preferences).toEqual(inside)
    expect(view.panel.messages).toBe(messages)
    expect(view.panel.composer.type).toBe(DanmakuComposer)
    expect(view.panel.composer.props.focusRequest).toBe(focus)
    expect(hooks.deps[0]).toEqual(deps)
    sendingState.sending = true
    expect(render({ style: 'comments', commentPreferences: inside }).panel.sending).toBe(true)
    expect(api.start).toHaveBeenCalledTimes(1); expect(api.history).toHaveBeenCalledTimes(1)
    expect(api.stop).not.toHaveBeenCalled(); expect(onToggle).not.toHaveBeenCalled()
  })
  it('评论列表和滚动弹幕共用同一游客订阅，切换样式不重连、不回放滚动积压；聚焦可重新唤醒列表', async () => {
    const onCommentPreferences = vi.fn()
    api.read.mockResolvedValueOnce({ ok: true, data: { phase: 'connected', mode: 'guest', revision: 1, cursor: 1, messages: [{ id: 1, username: '用***户', text: '评论正文', color: '#ffffff', receivedAt: Date.now() }] } })
    mount({ style: 'comments', onCommentPreferences }); await turns()
    let view = render({ style: 'comments', onCommentPreferences })
    expect(view.flights).toEqual([])
    expect(view.panel.messages).toHaveLength(1)
    expect(view.panel.messages[0].username).toBe('用***户')
    const deps = hooks.deps[0]
    const reveal = view.panel.reveal
    view.button.onPointerEnter(); view = render({ style: 'comments', onCommentPreferences })
    expect(view.panel.reveal).toBe(reveal + 1)
    view.button.onFocus(); view = render({ style: 'comments', onCommentPreferences })
    expect(view.panel.reveal).toBe(reveal + 2)
    view.panel.onPreferences({ pinned: true })
    expect(onCommentPreferences).toHaveBeenCalledWith({ pinned: true })
    expect(render({ style: 'overlay' }).panel).toBeUndefined()
    expect(hooks.deps[0]).toEqual(deps)
    await vi.advanceTimersByTimeAsync(400)
    expect(api.start).toHaveBeenCalledTimes(1)
    expect(api.stop).not.toHaveBeenCalled()
    expect(render({ style: 'overlay' }).flights).toEqual([])
  })
  it('由主进程batch驱动模式和消息代次，进退房保留已收到的评论，模式提示及时切换且不重新start', async () => {
    const message = (id: number, text: string) => ({ id, text, color: '#ffffff', receivedAt: Date.now() })
    api.read.mockResolvedValueOnce({ ok: true, data: { phase: 'connected', mode: 'guest', revision: 1, cursor: 1, messages: [message(1, '游客旧消息')] } })
    mount({ style: 'comments' }); await turns()
    expect(render({ style: 'comments' }).panel.mode).toBe('guest')
    expect(render({ style: 'comments' }).panel.messages.map((item: any) => item.text)).toEqual(['游客旧消息'])
    api.read.mockResolvedValueOnce({ ok: true, data: { phase: 'connected', mode: 'account', revision: 2, cursor: 2, messages: [message(2, '认证新消息')] } })
    await vi.advanceTimersByTimeAsync(400)
    const inside = render({ style: 'comments' }).panel
    expect(inside.mode).toBe('account')
    expect(inside.messages.map((item: any) => item.text)).toEqual(['游客旧消息', '认证新消息'])
    api.read.mockResolvedValueOnce({ ok: true, data: { phase: 'connecting', mode: 'guest', revision: 3, cursor: 2, messages: [] } })
    await vi.advanceTimersByTimeAsync(400)
    expect(render({ style: 'comments' }).panel.mode).toBe('guest')
    expect(render({ style: 'comments' }).panel.messages.map((item: any) => item.text)).toEqual(['游客旧消息', '认证新消息'])
    api.read.mockResolvedValueOnce({ ok: true, data: { phase: 'connected', mode: 'guest', revision: 3, cursor: 3, messages: [message(3, '恢复游客')] } })
    await vi.advanceTimersByTimeAsync(400)
    expect(render({ style: 'comments' }).panel.messages.map((item: any) => item.text)).toEqual(['游客旧消息', '认证新消息', '恢复游客'])
    expect(api.start).toHaveBeenCalledTimes(1); expect(api.stop).not.toHaveBeenCalled()
  })
  it('退出切回游客失败仍保留已读评论，持续接收不会再因100条显示上限淘汰记录', async () => {
    const message = (id: number) => ({ id, text: `正文${id}`, color: '#ffffff', receivedAt: Date.now() })
    api.read.mockResolvedValueOnce({ ok: true, data: { phase: 'connected', mode: 'account', revision: 1, cursor: 60, messages: Array.from({ length: 60 }, (_, index) => message(index + 1)) } })
    mount({ style: 'comments' }); await turns()
    api.read.mockResolvedValueOnce({ ok: true, data: { phase: 'error', mode: 'guest', revision: 2, cursor: 60, messages: [], error: '游客连接失败' } })
    await vi.advanceTimersByTimeAsync(400)
    const failed = render({ style: 'comments' }).panel
    expect(failed.mode).toBe('guest'); expect(failed.phase).toBe('error')
    expect(failed.messages).toHaveLength(60)
    api.read.mockResolvedValueOnce({ ok: true, data: { phase: 'connected', mode: 'account', revision: 3, cursor: 120, messages: Array.from({ length: 60 }, (_, index) => message(index + 61)) } })
    await vi.advanceTimersByTimeAsync(400)
    const list = render({ style: 'comments' }).panel.messages
    expect(list).toHaveLength(120)
    expect(list[0].id).toBe(1); expect(list.at(-1).id).toBe(120)
    expect(api.read).toHaveBeenLastCalledWith(subscription, 60)
    expect(api.start).toHaveBeenCalledTimes(1)
  })
  it('退出瞬间尚未读走的最后一条消息即使随错误批次返回也追加到评论，不因来源状态丢失', async () => {
    const message = { id: 1, text: '退出前最后一条', username: '平台昵称', color: '#ffffff', receivedAt: Date.now() }
    api.read.mockResolvedValueOnce({ ok: true, data: { phase: 'error', mode: 'guest', revision: 2, cursor: 1, messages: [message], error: '游客连接失败' } })
    mount({ style: 'comments' }); await turns()
    const panel = render({ style: 'comments' }).panel
    expect(panel.messages.map((item: any) => item.text)).toEqual(['退出前最后一条'])
    expect(panel.mode).toBe('guest'); expect(panel.phase).toBe('error')
    expect(render().flights).toEqual([])
    expect(api.stop).not.toHaveBeenCalled()
  })
  it('滚动模式退出时保留正在滚动的弹幕、不重播，已收评论仍保留用于切回列表', async () => {
    const message = { id: 1, text: '已收到弹幕', color: '#ffffff', receivedAt: Date.now() }
    api.read.mockResolvedValueOnce({ ok: true, data: { phase: 'connected', mode: 'account', revision: 1, cursor: 1, messages: [message] } })
    mount(); await turns()
    expect(render().flights).toHaveLength(1)
    api.read.mockResolvedValueOnce({ ok: true, data: { phase: 'connecting', mode: 'guest', revision: 2, cursor: 1, messages: [] } })
    await vi.advanceTimersByTimeAsync(400)
    expect(render().flights.map(item => item.children)).toEqual(['已收到弹幕'])
    expect(render({ style: 'comments' }).panel.messages.map((item: any) => item.text)).toEqual(['已收到弹幕'])
    expect(api.stop).not.toHaveBeenCalled()
  })
  it('游客断连时保留状态同步以响应后续进房，不自动重试连接；暂停时只展示进房状态不接收', async () => {
    api.read.mockResolvedValueOnce({ ok: true, data: { phase: 'error', mode: 'guest', revision: 1, cursor: 0, messages: [], error: '游客断连' } })
    mount({ style: 'comments' }); await turns()
    expect(render().button.className).toContain('has-error')
    expect(api.stop).not.toHaveBeenCalled()
    api.read.mockResolvedValueOnce({ ok: true, data: { phase: 'connected', mode: 'account', revision: 2, cursor: 0, messages: [] } })
    await vi.advanceTimersByTimeAsync(400)
    expect(render().button.className).not.toContain('has-error')
    expect(render({ style: 'comments' }).panel.mode).toBe('account')
    expect(api.start).toHaveBeenCalledTimes(1)
    cleanups.splice(0).forEach(cleanup => cleanup())
    api.start.mockClear(); api.read.mockClear()
    entry.entered = true
    mount({ style: 'comments', paused: true }); await turns()
    expect(render({ style: 'comments', paused: true }).panel.mode).toBe('account')
    entry.entered = false
    expect(render({ style: 'comments', paused: true }).panel.mode).toBe('guest')
    expect(api.start).not.toHaveBeenCalled(); expect(api.read).not.toHaveBeenCalled()
  })
  it('首次恢复最近100条且不回放到滚动画面，暂停时也可翻看缓存；向前每次100条且不修改实时cursor', async () => {
    const message = (id: number) => ({ id, text: `缓存${id}`, color: '#ffffff', receivedAt: Date.now() })
    api.history.mockResolvedValueOnce({ ok: true, data: { day: '2026-06-01', cursor: 300, hasMore: true, messages: Array.from({ length: 100 }, (_, index) => message(index + 201)) } })
    mount({ style: 'comments', paused: true }); await turns()
    let panel = render({ style: 'comments', paused: true }).panel
    expect(panel.messages).toHaveLength(100)
    expect(panel.hasEarlier).toBe(true)
    expect(api.start).not.toHaveBeenCalled(); expect(api.read).not.toHaveBeenCalled()
    expect(render().flights).toEqual([])
    let finish!: (value: unknown) => void
    api.history.mockImplementationOnce(() => new Promise(resolve => { finish = resolve }))
    panel.onLoadEarlier(); panel.onLoadEarlier(); await turns()
    expect(api.history).toHaveBeenLastCalledWith('6', 201)
    expect(api.history).toHaveBeenCalledTimes(2)
    expect(render({ style: 'comments', paused: true }).panel.loadingEarlier).toBe(true)
    finish({ ok: true, data: { day: '2026-06-01', cursor: 301, hasMore: true, messages: Array.from({ length: 100 }, (_, index) => message(index + 101)) } }); await turns()
    panel = render({ style: 'comments', paused: true }).panel
    expect(panel.messages).toHaveLength(200)
    expect(panel.messages[0].id).toBe(101); expect(panel.messages.at(-1).id).toBe(300)
    api.history.mockResolvedValueOnce({ ok: false, error: '读取失败' })
    panel.onLoadEarlier(); await turns()
    expect(render({ style: 'comments', paused: true }).panel.historyError).toContain('加载失败')
    expect(render({ style: 'comments', paused: true }).panel.messages).toHaveLength(200)
    api.history.mockResolvedValueOnce({ ok: true, data: { day: '2026-06-01', cursor: 301, hasMore: false, messages: Array.from({ length: 100 }, (_, index) => message(index + 1)) } })
    render({ style: 'comments', paused: true }).panel.onLoadEarlier(); await turns()
    expect(api.history).toHaveBeenLastCalledWith('6', 101)
    expect(render({ style: 'comments', paused: true }).panel.messages).toHaveLength(300)
    expect(render({ style: 'comments', paused: true }).panel.hasEarlier).toBe(false)
    expect(api.start).not.toHaveBeenCalled()
  })
  it('已恢复历史与实时读取游标分离，历史加载期间的新消息不丢失、不重复，返回卡片恢复缓存不回放', async () => {
    const message = (id: number) => ({ id, text: `正文${id}`, color: '#ffffff', receivedAt: Date.now() })
    api.history.mockResolvedValueOnce({ ok: true, data: { day: '2026-06-01', cursor: 200, hasMore: true, messages: Array.from({ length: 100 }, (_, index) => message(index + 101)) } })
    api.read.mockResolvedValueOnce({ ok: true, data: { phase: 'connected', mode: 'guest', revision: 1, cursor: 201, messages: [message(201)] } })
    mount(); await turns()
    expect(api.read).toHaveBeenCalledWith(subscription, 200)
    expect(render().flights.map(item => item.children)).toEqual(['正文201'])
    let finish!: (value: unknown) => void
    api.history.mockImplementationOnce(() => new Promise(resolve => { finish = resolve }))
    render({ style: 'comments' }).panel.onLoadEarlier()
    api.read.mockResolvedValueOnce({ ok: true, data: { phase: 'connected', mode: 'guest', revision: 1, cursor: 202, messages: [message(202)] } })
    await vi.advanceTimersByTimeAsync(400)
    finish({ ok: true, data: { day: '2026-06-01', cursor: 202, hasMore: false, messages: Array.from({ length: 100 }, (_, index) => message(index + 1)) } }); await turns()
    expect(render({ style: 'comments' }).panel.messages).toHaveLength(202)
    expect(new Set(render({ style: 'comments' }).panel.messages.map((item: any) => item.id)).size).toBe(202)
    await vi.advanceTimersByTimeAsync(400)
    expect(api.read).toHaveBeenLastCalledWith(subscription, 202)
    cleanups.splice(0).forEach(cleanup => cleanup())
    api.history.mockResolvedValueOnce({ ok: true, data: { day: '2026-06-01', cursor: 202, hasMore: true, messages: Array.from({ length: 100 }, (_, index) => message(index + 103)) } })
    api.read.mockResolvedValue({ ok: true, data: { phase: 'connected', mode: 'guest', revision: 1, cursor: 202, messages: [] } })
    mount(); await turns()
    expect(render().flights).toEqual([])
    expect(api.read).toHaveBeenLastCalledWith(subscription, 202)
  })
  it('历史请求在卸载后晚到不启动订阅、不覆盖另一房间；next打开才清昨日后的reset不会重播旧弹幕', async () => {
    let finish!: (value: unknown) => void
    api.history.mockImplementationOnce(() => new Promise(resolve => { finish = resolve }))
    mount(); cleanups.splice(0).forEach(cleanup => cleanup())
    finish({ ok: true, data: { day: '2026-06-01', cursor: 1, hasMore: false, messages: [{ id: 1, text: '不应回填', color: '#ffffff', receivedAt: Date.now() }] } }); await turns()
    expect(api.start).not.toHaveBeenCalled()
    expect(render({ style: 'comments' }).panel.messages).toEqual([])
    const today = { id: 2, text: '今日消息', color: '#ffffff', receivedAt: Date.now() }
    mount(); await turns()
    api.history.mockResolvedValueOnce({ ok: true, data: { day: '2026-06-02', cursor: 2, hasMore: false, messages: [today] } })
    api.read.mockResolvedValueOnce({ ok: true, data: { phase: 'connected', mode: 'guest', revision: 1, cursor: 2, day: '2026-06-02', reset: true, messages: [today] } })
    await vi.advanceTimersByTimeAsync(400)
    expect(render({ style: 'comments' }).panel.messages.map((item: any) => item.text)).toEqual(['今日消息'])
    expect(render().flights).toEqual([])
  })
  it('重新执行接收effect时不先清评论、不被最近100条覆盖；暂停/关闭/慢恢复和恢复失败都保留已加载记录', async () => {
    const message = (id: number) => ({ id, text: `今日弹幕${id}`, color: '#ffffff', receivedAt: Date.now() })
    const initial = Array.from({ length: 100 }, (_, index) => message(index + 101))
    api.history.mockResolvedValue({ ok: true, data: { day: '2026-06-01', cursor: 200, hasMore: true, messages: initial } })
    api.read.mockResolvedValue({ ok: true, data: { phase: 'connected', mode: 'guest', revision: 1, cursor: 200, messages: [] } })
    mount({ style: 'comments' }); await turns()
    api.history.mockResolvedValueOnce({ ok: true, data: { day: '2026-06-01', cursor: 200, hasMore: false, messages: Array.from({ length: 100 }, (_, index) => message(index + 1)) } })
    render({ style: 'comments' }).panel.onLoadEarlier(); await turns()
    expect(render({ style: 'comments' }).panel.messages).toHaveLength(200)
    cleanups.splice(0).forEach(cleanup => cleanup())
    let finish!: (result: unknown) => void
    api.history.mockImplementationOnce(() => new Promise(resolve => { finish = resolve }))
    mount({ style: 'comments', paused: true })
    expect(render({ style: 'comments', paused: true }).panel.messages).toHaveLength(200)
    finish({ ok: true, data: { day: '2026-06-01', cursor: 200, hasMore: true, messages: initial } }); await turns()
    expect(render({ style: 'comments', paused: true }).panel.messages).toHaveLength(200)
    expect(render({ style: 'comments', paused: true }).panel.hasEarlier).toBe(false)
    cleanups.splice(0).forEach(cleanup => cleanup())
    mount({ style: 'comments', enabled: false }); await turns()
    render({ style: 'comments', enabled: false }).send.onClick()
    expect(render({ style: 'comments', enabled: false }).panel.messages).toHaveLength(200)
    cleanups.splice(0).forEach(cleanup => cleanup())
    api.history.mockResolvedValueOnce({ ok: false, error: '临时失败' })
    mount({ style: 'comments', paused: true }); await turns()
    const panel = render({ style: 'comments', paused: true }).panel
    expect(panel.messages).toHaveLength(200)
    expect(panel.historyError).toContain('恢复失败')
    expect(api.start).toHaveBeenCalledTimes(1)
  })
  it('退房再进房/账号状态轮询不改变接收effect依赖，同一轮评论不消失、不请求覆盖历史', async () => {
    const received = { id: 1, text: '进房前已经看到的弹幕', color: '#ffffff', receivedAt: Date.now() }
    api.read.mockResolvedValueOnce({ ok: true, data: { phase: 'connected', mode: 'account', revision: 1, cursor: 1, messages: [received] } })
    mount({ style: 'comments' }); await turns()
    const deps = hooks.deps[0]
    for (const inside of [true, false, true]) {
      entry.entered = inside
      expect(render({ style: 'comments' }).panel.messages.map((item: any) => item.text)).toEqual([received.text])
      expect(hooks.deps[0]).toEqual(deps)
    }
    api.read.mockResolvedValueOnce({ ok: true, data: { phase: 'connected', mode: 'guest', revision: 2, cursor: 1, messages: [] } })
    await vi.advanceTimersByTimeAsync(400)
    api.read.mockResolvedValueOnce({ ok: true, data: { phase: 'connected', mode: 'account', revision: 3, cursor: 1, messages: [] } })
    await vi.advanceTimersByTimeAsync(400)
    expect(render({ style: 'comments' }).panel.messages.map((item: any) => item.text)).toEqual([received.text])
    expect(api.history).toHaveBeenCalledTimes(1)
    expect(api.start).toHaveBeenCalledTimes(1)
  })
  it('缺少新preload给出重启提示，不尝试直接网络或账号接口', async () => {
    vi.stubGlobal('window', { peek: {} })
    mount(); await turns()
    expect(render().button.className).toContain('has-error')
    expect(api.start).not.toHaveBeenCalled()
  })
})
