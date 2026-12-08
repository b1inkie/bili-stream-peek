import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createElement, type ReactElement } from 'react'
import { defaultCommentPreferences } from '../src/shared/danmaku-preferences'

const hooks = vi.hoisted(() => ({ values: [] as any[], refs: [] as { current: any }[], index: 0, refIndex: 0, effects: [] as { fn: () => void | (() => void); deps?: unknown[] }[] }))
vi.mock('react', async original => ({ ...await original<typeof import('react')>(),
  useState: (initial: unknown) => { const index = hooks.index++; if (!(index in hooks.values)) hooks.values[index] = initial; return [hooks.values[index], (value: any) => { hooks.values[index] = typeof value === 'function' ? value(hooks.values[index]) : value }] },
  useRef: (current: unknown) => { const index = hooks.refIndex++; hooks.refs[index] ||= { current }; return hooks.refs[index] },
  useEffect: (fn: () => void | (() => void), deps?: unknown[]) => hooks.effects.push({ fn, deps }),
  useLayoutEffect: (fn: () => void | (() => void), deps?: unknown[]) => hooks.effects.push({ fn, deps })
}))
import { CommentPanel } from '../src/renderer/src/CommentPanel'
import { VerticalSliderControl } from '../src/renderer/src/VerticalSliderControl'
import { Button, Hint, IconButton } from '../src/renderer/src/ui'

type Element = ReactElement<any>
const nodes = (element: Element): Element[] => [element, ...[element.props.children].flat(Infinity).filter(child => child && typeof child === 'object').flatMap(nodes)]
const changes = vi.fn()
const base: Parameters<typeof CommentPanel>[0] = { roomId: '6', messages: [], preferences: { ...defaultCommentPreferences }, reveal: 0, paused: false, phase: 'connected', error: '', onPreferences: changes }
let lastDeps: (unknown[] | undefined)[], cleanups: (void | (() => void))[]
function render(patch: Partial<typeof base> = {}) {
  hooks.index = 0; hooks.refIndex = 0; hooks.effects = []
  const tree = CommentPanel({ ...base, ...patch }) as Element
  const elements = nodes(tree)
  for (const [index, effect] of hooks.effects.entries()) {
    if (!lastDeps[index] || !effect.deps || effect.deps.some((dep, i) => !Object.is(dep, lastDeps[index]?.[i]))) {
      cleanups[index]?.(); cleanups[index] = effect.fn(); lastDeps[index] = effect.deps
    }
  }
  return { root: tree.props, sliders: elements.filter(element => element.type === VerticalSliderControl).map(element => element.props), elements }
}
class FakeNode {}
beforeEach(() => {
  vi.useFakeTimers(); hooks.values = []; hooks.refs = []; hooks.index = 0; hooks.refIndex = 0; hooks.effects = []; lastDeps = []; cleanups = []; changes.mockReset()
  vi.stubGlobal('Node', FakeNode)
})
afterEach(() => { cleanups.forEach(cleanup => cleanup?.()); vi.useRealTimers(); vi.unstubAllGlobals() })
describe('评论面板显示和外观', () => {
  it('未固定按设定时间渐隐且不可点击/聚焦，新弹幕不延长显示；聚焦开关的reveal重新显示', () => {
    render({ preferences: { ...base.preferences, hideAfter: 5 } })
    vi.advanceTimersByTime(4000)
    const patch = { preferences: { ...base.preferences, hideAfter: 5 }, messages: [{ id: 1, text: '新消息', color: '#ffffff', receivedAt: Date.now() }] }
    expect(render(patch).root['aria-hidden']).toBe(false)
    vi.advanceTimersByTime(1000)
    expect(render(patch).root.className).toContain('is-hidden')
    expect(render(patch).root.inert).toBe(true)
    render({ ...patch, reveal: 1 })
    expect(render({ ...patch, reveal: 1 }).root.className).toContain('is-visible')
    vi.advanceTimersByTime(5000)
    expect(render({ ...patch, reveal: 1 }).root['aria-hidden']).toBe(true)
  })
  it('未固定可设为1秒：满1秒才进入渐隐，重新唤回后仍按1秒计时', () => {
    const patch = { preferences: { ...base.preferences, hideAfter: 1 } }
    render(patch)
    vi.advanceTimersByTime(999)
    expect(render(patch).root['aria-hidden']).toBe(false)
    vi.advanceTimersByTime(1)
    expect(render(patch).root['aria-hidden']).toBe(true)
    render({ ...patch, reveal: 1 })
    expect(render({ ...patch, reveal: 1 }).root['aria-hidden']).toBe(false)
    vi.advanceTimersByTime(999)
    expect(render({ ...patch, reveal: 1 }).root['aria-hidden']).toBe(false)
    vi.advanceTimersByTime(1)
    expect(render({ ...patch, reveal: 1 }).root['aria-hidden']).toBe(true)
  })
  it('固定时常显，取消固定后开始计时；鼠标/键盘交互时不消失，离开再计时', () => {
    const pinned = { ...base.preferences, pinned: true, hideAfter: 5 }
    render({ preferences: pinned }); vi.advanceTimersByTime(65000)
    expect(render({ preferences: pinned }).root['aria-hidden']).toBe(false)
    render({ preferences: { ...pinned, pinned: false } })
    const view = render({ preferences: { ...pinned, pinned: false } })
    view.root.onPointerEnter(); render({ preferences: { ...pinned, pinned: false } })
    vi.advanceTimersByTime(10000)
    expect(render({ preferences: { ...pinned, pinned: false } }).root['aria-hidden']).toBe(false)
    render({ preferences: { ...pinned, pinned: false } }).root.onFocusCapture()
    render({ preferences: { ...pinned, pinned: false } }).root.onPointerLeave()
    render({ preferences: { ...pinned, pinned: false } }); vi.advanceTimersByTime(10000)
    expect(render({ preferences: { ...pinned, pinned: false } }).root['aria-hidden']).toBe(false)
    render({ preferences: { ...pinned, pinned: false } }).root.onBlurCapture({ relatedTarget: null, currentTarget: { contains: () => false } })
    render({ preferences: { ...pinned, pinned: false } }); vi.advanceTimersByTime(5000)
    expect(render({ preferences: { ...pinned, pinned: false } }).root['aria-hidden']).toBe(true)
  })
  it('底部发送区在接收关闭时仍可用，输入焦点期间暂停渐隐，离开后恢复计时', () => {
    const patch = { receiving: false, composer: createElement('span', null, '共享发送输入'), preferences: { ...base.preferences, hideAfter: 5 } }
    let view = render(patch)
    expect(view.elements.find(element => element.props.className === 'comment-panel-empty')!.props.children).toContain('仍可发送')
    const slot = view.elements.find(element => element.props.className === 'comment-panel-composer')!
    slot.props.onFocusCapture(); render(patch)
    vi.advanceTimersByTime(10000)
    expect(render(patch).root['aria-hidden']).toBe(false)
    slot.props.onBlurCapture({ relatedTarget: null, currentTarget: { contains: () => false } }); render(patch)
    vi.advanceTimersByTime(5000)
    expect(render(patch).root['aria-hidden']).toBe(true)
  })
  it('鼠标点过按钮后残留的DOM焦点不阻止渐隐；键盘交互仍保留面板，空格滚动不触发全局播放', () => {
    const patch = { preferences: { ...base.preferences, hideAfter: 5 } }
    render(patch).root.onPointerEnter()
    render(patch).root.onPointerDownCapture()
    render(patch).root.onFocusCapture()
    render(patch).root.onPointerLeave()
    render(patch); vi.advanceTimersByTime(5000)
    expect(render(patch).root['aria-hidden']).toBe(true)
    render({ ...patch, reveal: 1 })
    const revealed = { ...patch, reveal: 1 }
    render(revealed).root.onKeyDownCapture()
    render(revealed); vi.advanceTimersByTime(10000)
    expect(render(revealed).root['aria-hidden']).toBe(false)
    const region = render(revealed).elements.find(element => element.props.className === 'comment-panel-messages')!
    const event = { key: ' ', stopPropagation: vi.fn() }
    region.props.onKeyDown(event)
    expect(event.stopPropagation).toHaveBeenCalledTimes(1)
  })
  it('靠近底部时新消息自动跟随，手动向上翻阅时不强制滚回底部', () => {
    const view = render()
    const region = view.elements.find(element => element.props.className === 'comment-panel-messages')!
    const element = { scrollTop: 200, scrollHeight: 500, clientHeight: 100 }
    region.props.ref.current = element
    const messages = [{ id: 1, text: '新消息', color: '#ffffff', receivedAt: 1 }]
    render({ messages })
    expect(element.scrollTop).toBe(500)
    element.scrollTop = 100; region.props.onScroll({ currentTarget: element })
    render({ messages: [...messages, { ...messages[0], id: 2 }] })
    expect(element.scrollTop).toBe(100)
    element.scrollTop = 400; region.props.onScroll({ currentTarget: element })
    element.scrollHeight = 600
    render({ messages: [...messages, { ...messages[0], id: 3 }] })
    expect(element.scrollTop).toBe(600)
  })
  it('同一排三个竖条互斥，旧条的晚到关闭不能关闭新条；面板隐藏后不残留展开状态', () => {
    const patch = { preferences: { ...base.preferences, hideAfter: 5 } }
    let view = render(patch)
    expect(view.sliders.map(control => control.open)).toEqual([false, false, false])
    const first = view.sliders[0]
    first.onOpenChange(true)
    view = render(patch)
    expect(view.sliders.map(control => control.open)).toEqual([true, false, false])
    view.sliders[1].onOpenChange(true)
    first.onOpenChange(false)
    view = render(patch)
    expect(view.sliders.map(control => control.open)).toEqual([false, true, false])
    view.sliders[2].onOpenChange(true)
    view = render(patch)
    expect(view.sliders.map(control => control.open)).toEqual([false, false, true])
    vi.advanceTimersByTime(5000)
    expect(render(patch).sliders.map(control => control.open)).toEqual([false, false, false])
    render({ ...patch, reveal: 1 })
    expect(render({ ...patch, reveal: 1 }).sliders.map(control => control.open)).toEqual([false, false, false])
  })
  it('三个按钮分别调固定/1~60秒、仅背景透明度和字号；仅发送对应字段', () => {
    const view = render()
    expect(view.sliders).toHaveLength(3)
    expect(view.sliders[0]).toMatchObject({ min: 1, max: 60, value: 15, pressed: false, suffix: '秒' })
    view.sliders[0].onClick(); expect(changes).toHaveBeenLastCalledWith({ pinned: true })
    view.sliders[0].onChange(60); expect(changes).toHaveBeenLastCalledWith({ hideAfter: 60 })
    view.sliders[0].onChange(1); expect(changes).toHaveBeenLastCalledWith({ hideAfter: 1 })
    expect(view.sliders[1]).toMatchObject({ min: 0, max: 100, value: 15, suffix: '%' })
    view.sliders[1].onChange(100); expect(changes).toHaveBeenLastCalledWith({ opacity: 0 })
    view.sliders[2].onChange(22); expect(changes).toHaveBeenLastCalledWith({ fontSize: 22 })
    expect(view.root.style).toEqual({ '--comment-background-opacity': 0.85, '--comment-font-size': '14px' })
  })
  it('标题栏只在游客模式显示提示，认证模式不显示账号模式文案或身份', () => {
    const guest = render({ mode: 'guest' })
    expect(guest.elements.find(element => element.props.className === 'comment-guest-mode')!.props.children).toBe('游客模式')
    const account = render({ mode: 'account' })
    expect(account.elements.filter(element => element.props.className === 'comment-guest-mode')).toEqual([])
    expect(account.elements.find(element => element.type === 'strong')!.props.children).toBe('弹幕')
    expect(account.elements.some(element => element.props.children === '账号模式' || element.props.children === '非游客模式')).toBe(false)
  })
  it('仅每条列表消息提供HH:mm共享悬浮提示，优先平台发送时间，缺失回退接收时间；行可键盘聚焦，隐藏面板关闭提示', () => {
    const sentAt = new Date(2026, 5, 1, 9, 7).getTime(), receivedAt = new Date(2026, 5, 1, 10, 25).getTime()
    const messages = [{ id: 1, text: '平台发送时间', color: '#ffffff', sentAt, receivedAt }, { id: 2, text: '接收时间回退', color: '#ffffff', receivedAt }]
    const patch = { messages, preferences: { ...base.preferences, hideAfter: 5 } }
    let view = render(patch)
    const hints = view.elements.filter(element => element.type === Hint && element.props.children?.props.className === 'comment-message')
    expect(hints.map(element => element.props.label)).toEqual(['09:07', '10:25'])
    for (const hint of hints) {
      expect(hint.props).toMatchObject({ side: 'left', delayDuration: 200, disabled: false })
      expect(hint.props.children.type).toBe('div')
      expect(hint.props.children.props).toMatchObject({ className: 'comment-message', tabIndex: 0 })
      expect(hint.props.children.props.title).toBeUndefined()
    }
    vi.advanceTimersByTime(5000)
    view = render(patch)
    expect(view.elements.filter(element => element.type === Hint && element.props.children?.props.className === 'comment-message').every(element => element.props.disabled)).toBe(true)
  })
  it('加载更早入口在消息列表顶部而非标题栏，加载时禁用，前插后保留阅读位置且新消息不拉回底部', () => {
    const message = (id: number) => ({ id, text: `正文${id}`, color: '#ffffff', receivedAt: Date.now() })
    const onLoadEarlier = vi.fn(), messages = [message(101), message(102)]
    let view = render({ messages, hasEarlier: true, onLoadEarlier })
    const region = view.elements.find(element => element.props.className === 'comment-panel-messages')!
    const element = { scrollTop: 0, scrollHeight: 500, clientHeight: 100, querySelector: () => undefined }
    region.props.ref.current = element
    region.props.onScroll({ currentTarget: element })
    const control = region.props.children.flat(Infinity).find((element: Element) => element?.props?.className === 'comment-history-control')!
    expect(control.props.children.type).toBe(Button)
    control.props.children.props.onClick()
    expect(onLoadEarlier).toHaveBeenCalledTimes(1)
    element.scrollHeight = 900
    view = render({ messages: [message(1), ...messages], hasEarlier: true, onLoadEarlier })
    expect(element.scrollTop).toBe(400)
    element.scrollHeight = 950
    render({ messages: [message(1), ...messages, message(103)], hasEarlier: true, onLoadEarlier })
    expect(element.scrollTop).toBe(400)
    const loading = render({ messages, hasEarlier: true, loadingEarlier: true, onLoadEarlier })
    const button = loading.elements.find(element => element.type === Button)!
    expect(button.props.disabled).toBe(true)
    button.props.onClick()
    expect(onLoadEarlier).toHaveBeenCalledTimes(1)
    expect(render({ messages, hasEarlier: false }).elements.filter(element => element.props.className === 'comment-history-control')).toEqual([])
    expect(render({ messages, historyError: '更早弹幕加载失败，请重试' }).elements.find(element => element.props.className === 'comment-history-error')!.props.children).toContain('加载失败')
  })
  it('内嵌标题栏及输入框失去交互1秒后才渐隐，正文常显；重新移入立即可操作且不跳阅读位置', () => {
    const messages = [{ id: 1, text: '不清除正文', color: '#ffffff', receivedAt: Date.now() }]
    const patch = { preferences: { ...base.preferences, placement: 'inside' as const, pinned: true }, messages, composer: createElement('span', null, '输入区') }
    let view = render(patch)
    const list = view.elements.find(element => element.props.className === 'comment-panel-messages')!
    const element = { scrollTop: 40, scrollHeight: 500, clientHeight: 100 }
    list.props.ref.current = element
    list.props.onScroll({ currentTarget: element })
    vi.advanceTimersByTime(999)
    expect(render(patch).root['data-controls-hidden']).toBe(false)
    vi.advanceTimersByTime(1); view = render(patch)
    expect(view.root['data-controls-hidden']).toBe(true)
    expect(view.root['aria-hidden']).toBe(false)
    expect(view.elements.find(element => element.props.className === 'comment-panel-heading')!.props.inert).toBe(true)
    expect(view.elements.find(element => element.props.className === 'comment-panel-composer')!.props.inert).toBe(true)
    expect(view.elements.find(element => element.props.className === 'comment-text')!.props.children).toBe('不清除正文')
    expect(element.scrollTop).toBe(40)
    view.root.onPointerEnter(); view = render(patch)
    expect(view.root['data-controls-hidden']).toBe(false)
    expect(view.elements.find(element => element.props.className === 'comment-panel-heading')!.props.inert).toBe(false)
    vi.advanceTimersByTime(2000); expect(render(patch).root['data-controls-hidden']).toBe(false)
    render(patch).root.onPointerLeave(); render(patch)
    vi.advanceTimersByTime(1000)
    expect(render(patch).root['data-controls-hidden']).toBe(true)
    expect(element.scrollTop).toBe(40)
  })
  it('内嵌保留键盘聚焦/输入及发送中的控件，鼠标离开不误隐藏；完成后再计1秒', () => {
    const patch = { preferences: { ...base.preferences, placement: 'inside' as const, pinned: true }, composer: createElement('span', null, '输入区') }
    let view = render(patch)
    view.root.onFocusCapture(); render(patch)
    vi.advanceTimersByTime(2000)
    expect(render(patch).root['data-controls-hidden']).toBe(false)
    render(patch).root.onBlurCapture({ relatedTarget: null, currentTarget: { contains: () => false } }); render(patch)
    vi.advanceTimersByTime(1000)
    expect(render(patch).root['data-controls-hidden']).toBe(true)
    const composer = render(patch).elements.find(element => element.props.className === 'comment-panel-composer')!
    composer.props.onFocusCapture(); render(patch)
    vi.advanceTimersByTime(2000)
    expect(render(patch).root['data-controls-hidden']).toBe(false)
    composer.props.onBlurCapture({ relatedTarget: null, currentTarget: { contains: () => false } }); render(patch)
    render({ ...patch, sending: true }); vi.advanceTimersByTime(10000)
    expect(render({ ...patch, sending: true }).root['data-controls-hidden']).toBe(false)
    render(patch); vi.advanceTimersByTime(999)
    expect(render(patch).root['data-controls-hidden']).toBe(false)
    vi.advanceTimersByTime(1); expect(render(patch).root['data-controls-hidden']).toBe(true)
  })
  it('打开竖条时内嵌控件保持，取消调节才倒计时；旧鼠标焦点不会阻止渐隐', () => {
    const patch = { preferences: { ...base.preferences, placement: 'inside' as const, pinned: true } }
    let view = render(patch)
    view.sliders[1].onOpenChange(true); render(patch)
    vi.advanceTimersByTime(2000)
    expect(render(patch).root['data-controls-hidden']).toBe(false)
    render(patch).sliders[1].onOpenChange(false); render(patch)
    render(patch).root.onPointerDownCapture(); render(patch).root.onFocusCapture(); render(patch)
    vi.advanceTimersByTime(1000)
    expect(render(patch).root['data-controls-hidden']).toBe(true)
    render({ ...patch, reveal: 1 }); expect(render({ ...patch, reveal: 1 }).root['data-controls-hidden']).toBe(false)
  })
  it('外置不额外隐藏标题/输入，内嵌不固定时整面板仍按原5秒规则渐隐；切换位置保留列表DOM及草稿slot', () => {
    const composer = createElement('span', null, '草稿组件')
    const patch = { composer, preferences: { ...base.preferences, pinned: true } }
    render(patch); vi.advanceTimersByTime(2000)
    let view = render(patch)
    expect(view.root['data-controls-hidden']).toBe(false)
    const list = view.elements.find(element => element.props.className === 'comment-panel-messages')!
    const change = view.elements.find(element => element.type === IconButton)!
    expect(change.props.label).toBe('移入画面右侧')
    change.props.onClick()
    expect(changes).toHaveBeenCalledExactlyOnceWith({ placement: 'inside' })
    const inner = { ...patch, preferences: { ...patch.preferences, placement: 'inside' as const, pinned: false, hideAfter: 5 } }
    view = render(inner)
    expect(view.root.className).toContain('is-inside')
    expect(view.elements.find(element => element.props.className === 'comment-panel-messages')!.props.ref).toBe(list.props.ref)
    expect(view.elements.find(element => element.props.className === 'comment-panel-composer')!.props.children).toBe(composer)
    vi.advanceTimersByTime(1000)
    expect(render(inner).root['data-controls-hidden']).toBe(true)
    expect(render(inner).root['aria-hidden']).toBe(false)
    vi.advanceTimersByTime(4000)
    expect(render(inner).root['aria-hidden']).toBe(true)
    const back = render(inner).elements.find(element => element.type === IconButton)!
    expect(back.props.label).toBe('移到画面外侧')
    back.props.onClick(); expect(changes).toHaveBeenLastCalledWith({ placement: 'outside' })
    const event = { stopPropagation: vi.fn() }
    render(inner).root.onPointerDown(event); render(inner).root.onMouseDown(event)
    expect(event.stopPropagation).toHaveBeenCalledTimes(2)
  })
  it('内嵌切换保留手动翻阅的scrollTop，发送期间不触发整面板渐隐，卸载取消1秒计时', () => {
    const patch = { preferences: { ...base.preferences, placement: 'outside' as const, pinned: true }, messages: [{ id: 1, text: '已读记录', color: '#ffffff', receivedAt: 1 }] }
    let view = render(patch)
    const list = view.elements.find(element => element.props.className === 'comment-panel-messages')!
    const element = { scrollTop: 140, scrollHeight: 600, clientHeight: 100 }
    list.props.ref.current = element; list.props.onScroll({ currentTarget: element })
    view.elements.find(element => element.type === IconButton)!.props.onClick()
    element.scrollTop = 90 // 模拟宽度改变时浏览器对可滚动范围的临时调整。
    const inside = { ...patch, preferences: { ...patch.preferences, placement: 'inside' as const, pinned: false, hideAfter: 5 } }
    render(inside)
    expect(element.scrollTop).toBe(140)
    render({ ...inside, sending: true }); vi.advanceTimersByTime(6000)
    expect(render({ ...inside, sending: true }).root['aria-hidden']).toBe(false)
    expect(render({ ...inside, sending: true }).root['data-controls-hidden']).toBe(false)
    render(inside)
    cleanups.forEach(cleanup => cleanup?.()); cleanups = []
    vi.advanceTimersByTime(6000)
    view = render(inside)
    expect(view.root['data-controls-hidden']).toBe(false)
    expect(view.root['aria-hidden']).toBe(false)
  })
  it('列表正文复用安全表情组件，昵称和时间提示仍保持原样', () => {
    const emote = { text: '[热]', url: 'https://i0.hdslb.com/bfs/live/6df760280b17a6cbac8c1874d357298f982ba4cf.png', width: 20, height: 20 }
    const view = render({ messages: [{ id: 1, text: '你好[热]', username: '平台昵称', color: '#ffffff', emotes: [emote], receivedAt: Date.now() }] })
    const body = view.elements.find(element => element.props.className === 'comment-text')!.props.children
    expect(body[0]).toBe('你好')
    expect(body[1].props.emote).toEqual(emote)
    expect(view.elements.find(element => element.props.className === 'comment-username')!.props.children).toBe('平台昵称')
    const hint = view.elements.find(element => element.type === Hint && element.props.children?.props.className === 'comment-message')!
    expect(hint.props).toMatchObject({ showOnFocus: true, className: 'danmaku-emote-hint', disabled: false })
    expect(hint.props.label.props.className).toBe('danmaku-message-preview')
    expect(hint.props.label.props.children[0].props.children[0].props.emote).toEqual(emote)
    const hidden = render({ messages: [{ id: 1, text: '[热]', color: '#ffffff', emotes: [{ ...emote, whole: true }], receivedAt: Date.now() }], preferences: { ...base.preferences, hideAfter: 5 } })
    expect(hidden.elements.find(element => element.props.className === 'comment-text')!.props.children[0].props.variant).toBe('sticker')
  })
  it('用户名+正文按纯文本显示，游客缺失昵称回退；连接/暂停/错误不伪装成空白成功', () => {
    const view = render({ messages: [{ id: 1, text: '<b>正文</b>', username: '用***户', color: '#ff0000', receivedAt: 1 }, { id: 2, text: '普通文字', color: '#ffffff', receivedAt: 2 }] })
    expect(view.elements.filter(element => element.props.className === 'comment-username').map(element => element.props.children)).toEqual(['用***户', '匿名用户'])
    expect(view.elements.filter(element => element.props.className === 'comment-text').map(element => element.props.children)).toEqual(['<b>正文</b>', '普通文字'])
    expect(view.elements.every(element => !element.props.dangerouslySetInnerHTML)).toBe(true)
    expect(render({ paused: true }).elements.find(element => element.props.className === 'comment-panel-empty')!.props.children).toContain('已暂停')
    expect(render({ phase: 'error', error: '游客断开' }).elements.find(element => element.props.className === 'comment-panel-empty')!.props.children).toBe('游客断开')
    expect(render({ phase: 'connecting' }).elements.find(element => element.props.className === 'comment-panel-empty')!.props.children).toContain('正在连接')
  })
})
