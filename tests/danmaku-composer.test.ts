import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { ReactElement } from 'react'
import type { RoomEntryStatus } from '../src/shared/room-entry'

const hooks = vi.hoisted(() => ({ refs: [] as { current: any }[], index: 0, effects: [] as { fn: () => void | (() => void); deps?: unknown[] }[], status: undefined as RoomEntryStatus | undefined, draft: { text: '草稿', sending: false, error: '', notice: '' }, set: vi.fn(), send: vi.fn(), enter: vi.fn() }))
vi.mock('react', async original => ({ ...await original<typeof import('react')>(),
  useRef: (current: unknown) => { const index = hooks.index++; hooks.refs[index] ||= { current }; return hooks.refs[index] },
  useEffect: (fn: () => void | (() => void), deps?: unknown[]) => hooks.effects.push({ fn, deps })
}))
vi.mock('../src/renderer/src/room-entry-state', () => ({ useRoomEntries: (selector: (state: unknown) => unknown) => selector({ entries: hooks.status ? { '6': hooks.status } : {} }) }))
vi.mock('../src/renderer/src/danmaku-drafts', () => ({ useDanmakuDrafts: (selector: (state: unknown) => unknown) => selector({ drafts: { '6': hooks.draft } }), emptyDanmakuDraft: { text: '', sending: false, error: '', notice: '' }, setDanmakuDraft: hooks.set, sendDanmakuDraft: hooks.send }))
vi.mock('../src/renderer/src/room-entry-request', () => ({ requestRoomEntry: hooks.enter }))
import { DanmakuComposer } from '../src/renderer/src/DanmakuComposer'
import { Hint } from '../src/renderer/src/ui'
import { LoaderCircle, Send } from 'lucide-react'

type Element = ReactElement<any>
const nodes = (element: Element): Element[] => [element, ...[element.props.children].flat(Infinity).filter(child => child && typeof child === 'object').flatMap(nodes)]
const escape = vi.fn(), activity = vi.fn(), frames = new Map<number, () => void>()
const session: RoomEntryStatus = { roomId: '6', accountId: 'test-account', accountName: '当前进房账号', phase: 'entered', sessionId: 'fe0b64c3-76c5-45ea-9a94-5cdd1ee08c29' }
function render(patch: Partial<Parameters<typeof DanmakuComposer>[0]> = {}) {
  hooks.index = 0; hooks.effects = []
  const tree = DanmakuComposer({ roomId: '6', roomName: '测试主播', onEscape: escape, onActivity: activity, ...patch }) as Element
  const elements = nodes(tree)
  return { root: tree.props, input: elements.find(element => element.type === 'input')!.props,
    button: elements.find(element => element.type === 'button' && element.props.className === 'icon-button danmaku-submit')!.props,
    hint: elements.find(element => element.type === Hint && element.props.className === 'danmaku-composer-hint')!.props,
    count: elements.find(element => element.props.className?.startsWith('danmaku-send-count'))!.props, elements }
}
function key(name: string, patch = {}) { return { key: name, repeat: false, nativeEvent: { isComposing: false, keyCode: 0 }, preventDefault: vi.fn(), stopPropagation: vi.fn(), ...patch } }
beforeEach(() => {
  hooks.refs = []; hooks.index = 0; hooks.effects = []; hooks.status = session; hooks.draft = { text: '草稿', sending: false, error: '', notice: '' }
  hooks.set.mockReset(); hooks.send.mockReset(); hooks.enter.mockReset(); escape.mockReset(); activity.mockReset(); frames.clear()
  vi.stubGlobal('requestAnimationFrame', (fn: () => void) => { frames.set(1, fn); return 1 }); vi.stubGlobal('cancelAnimationFrame', (id: number) => frames.delete(id))
  vi.stubGlobal('document', { querySelector: () => null, activeElement: null })
})
afterEach(() => vi.unstubAllGlobals())
describe('两种布局共用的显式弹幕输入', () => {
  it('界面只有输入框与图标按钮；信息仅在输入框指针悬停提示中，Enter或点击才提交', () => {
    const view = render()
    expect(view.root['data-shortcut-native']).toBe(true)
    const hintNodes = nodes(view.hint.label)
    expect(hintNodes.some(element => element.props.children === '当前账号：当前进房账号')).toBe(true)
    expect(view.hint).toMatchObject({ side: 'bottom', hoverOnly: true, delayDuration: 150, className: 'danmaku-composer-hint' })
    expect(view.hint.showOnFocus).toBeUndefined()
    expect(view.hint.children.type).toBe('input')
    expect(view.elements.filter(element => element.type === 'input')).toHaveLength(1)
    expect(view.elements.filter(element => element.type === 'button')).toHaveLength(1)
    expect(view.button.children.type).toBe(Send)
    expect(view.button['aria-label']).toBe('发送弹幕')
    expect(view.elements.some(element => element.props.className === 'danmaku-send-context' || element.props.className === 'danmaku-send-meta')).toBe(false)
    expect(view.count.children.join('')).toBe('2/20')
    expect(view.input['aria-label']).toBe('发送到 测试主播 的弹幕')
    expect(view.input.readOnly).toBe(false)
    expect(hooks.send).not.toHaveBeenCalled()
    view.input.onChange({ target: { value: '新草稿' } }); expect(hooks.set).toHaveBeenCalledExactlyOnceWith('6', '新草稿')
    const event = key('Enter'); view.input.onKeyDown(event)
    expect(event.preventDefault).toHaveBeenCalled(); expect(event.stopPropagation).toHaveBeenCalled()
    expect(hooks.send).toHaveBeenCalledExactlyOnceWith('6')
    view.button.onClick(); expect(hooks.send).toHaveBeenCalledTimes(2)
  })
  it('IME选字/组合期间Enter及长按不发送；Space是输入字符，不preventDefault、不控制播放', () => {
    const view = render()
    for (const event of [key('Enter', { nativeEvent: { isComposing: true } }), key('Enter', { nativeEvent: { keyCode: 229 } }), key('Enter', { repeat: true })]) view.input.onKeyDown(event)
    view.input.onCompositionStart(); view.input.onKeyDown(key('Enter')); view.input.onCompositionEnd()
    expect(hooks.send).not.toHaveBeenCalled()
    const space = key(' '); view.input.onKeyDown(space); view.root.onKeyDown(space)
    expect(space.preventDefault).not.toHaveBeenCalled(); expect(space.stopPropagation).toHaveBeenCalled()
    view.input.onKeyDown(key('Enter')); expect(hooks.send).toHaveBeenCalledTimes(1)
  })
  it('Esc收起但不清草稿，组合期间Esc仅结束输入法；字数超限/空白/发送中禁用按钮', () => {
    const view = render()
    view.root.onKeyDown(key('Escape', { nativeEvent: { isComposing: true } }))
    expect(escape).not.toHaveBeenCalled()
    view.root.onKeyDown(key('Escape')); expect(escape).toHaveBeenCalledTimes(1)
    expect(hooks.set).not.toHaveBeenCalled()
    for (const text of [' ', '长'.repeat(21)]) { hooks.draft.text = text; expect(render().button.disabled).toBe(true) }
    hooks.draft.text = '正文'; hooks.draft.sending = true
    expect(render().button.disabled).toBe(true)
  })
  it('未进入时同一个图标显式引导进房，不自动进入/发草稿；进入中/旧session禁发，退房保留草稿', () => {
    hooks.status = undefined
    let view = render()
    expect(view.input.readOnly).toBe(true); expect(view.button.disabled).toBe(false)
    expect(hooks.enter).not.toHaveBeenCalled()
    expect(view.button['aria-label']).toBe('选择账号并进入直播间')
    view.button.onClick(); expect(hooks.enter).toHaveBeenCalledExactlyOnceWith('6')
    view.input.onKeyDown(key('Enter')); expect(hooks.send).not.toHaveBeenCalled()
    hooks.status = { ...session, phase: 'entering' }; view = render()
    expect(view.button.disabled).toBe(true); expect(view.input.readOnly).toBe(true)
    hooks.status = { ...session, sessionId: undefined }
    expect(render().button.disabled).toBe(true)
    expect(render().input.value).toBe('草稿')
    expect(nodes(render().hint.label).some(element => element.props.role === 'alert')).toBe(true)
  })
  it('无论是否进入都只聚焦输入框，不自动进房或强制显示提示；离开取消动画帧', () => {
    let view = render({ focusRequest: 1 })
    const inputFocus = vi.fn()
    view.input.ref.current = { focus: inputFocus }
    hooks.effects[0].fn(); frames.get(1)!()
    expect(inputFocus).toHaveBeenCalledWith({ preventScroll: true })
    hooks.status = undefined; view = render({ focusRequest: 2 })
    const cleanup = hooks.effects[0].fn(); frames.get(1)!()
    expect(inputFocus).toHaveBeenCalledTimes(2)
    expect(hooks.enter).not.toHaveBeenCalled()
    if (typeof cleanup === 'function') cleanup()
    expect(frames.size).toBe(0)
    expect(hooks.send).not.toHaveBeenCalled()
  })
  it('进房状态变化不抢走别处的焦点，账号选择弹窗存在时不会突破焦点锁', () => {
    const inputFocus = vi.fn(), outside = {}, query = vi.fn((): unknown => null)
    vi.stubGlobal('document', { querySelector: query, activeElement: outside })
    let view = render({ focusRequest: 1 })
    view.root.ref.current = { contains: () => false }
    view.input.ref.current = { focus: inputFocus }
    hooks.effects[0].fn(); frames.get(1)!()
    expect(inputFocus).toHaveBeenCalledTimes(1)
    hooks.status = undefined
    view = render({ focusRequest: 1 })
    hooks.effects[0].fn(); frames.get(1)!()
    expect(inputFocus).toHaveBeenCalledTimes(1)
    hooks.status = session; query.mockReturnValue({})
    view = render({ focusRequest: 2 }); hooks.effects[0].fn(); frames.get(1)!()
    expect(inputFocus).toHaveBeenCalledTimes(1)
    expect(hooks.send).not.toHaveBeenCalled()
  })
  it('StrictMode的setup→cleanup→setup不会消耗尚未执行的聚焦请求，仍只聚焦不发送', () => {
    const view = render({ focusRequest: 1 }), focus = vi.fn()
    view.root.ref.current = { contains: () => false }
    view.input.ref.current = { focus }
    const firstCleanup = hooks.effects[0].fn()
    if (typeof firstCleanup === 'function') firstCleanup()
    expect(frames.size).toBe(0)
    render({ focusRequest: 1 }); hooks.effects[0].fn(); frames.get(1)!()
    expect(focus).toHaveBeenCalledExactlyOnceWith({ preventScroll: true })
    expect(hooks.send).not.toHaveBeenCalled()
  })
  it('实际额度计数内嵌输入右侧，遵守账号额度而非固定20；超限标红但不截断，Emoji按码点', () => {
    hooks.status = { ...session, danmakuLimit: { maxLength: 40, source: 'platform' } }
    hooks.draft.text = '😀'.repeat(30)
    let view = render()
    expect(view.count.children.join('')).toBe('30/40')
    expect(view.count['aria-hidden']).toBe('true')
    expect(view.input.style.paddingRight).toBe('44px')
    expect(view.input['aria-invalid']).toBe(false)
    expect(view.button.disabled).toBe(false)
    expect(nodes(view.hint.label).some(element => element.props.children === '当前账号在该房间的字数限制：40字')).toBe(true)
    hooks.draft.text = '字'.repeat(41); view = render()
    expect(view.button.disabled).toBe(true)
    expect(view.count.className).toContain('is-invalid')
    expect(view.input.value).toHaveLength(41)
    hooks.status = { ...session, danmakuLimit: { maxLength: 20, source: 'fallback' } }
    view = render()
    expect(view.count.children.join('')).toBe('41/20')
    expect(nodes(view.hint.label).some(element => element.props.children === '字数限制获取失败，暂按20字限制')).toBe(true)
  })
  it('发送错误/成功/发送中只进提示和图标状态，不再占据额外行', () => {
    hooks.draft.error = '发送结果未确认'
    let view = render()
    expect(view.input['aria-invalid']).toBe(true)
    expect(nodes(view.hint.label).find(element => element.props.role === 'alert')!.props.children).toBe('发送结果未确认')
    expect(view.elements.some(element => element.props.role === 'alert')).toBe(false)
    hooks.draft.error = ''; hooks.draft.notice = '已发送'; view = render()
    expect(nodes(view.hint.label).find(element => element.props.role === 'status')!.props.children).toBe('已发送')
    hooks.draft.notice = ''; hooks.draft.sending = true; view = render()
    expect(view.button.children.type).toBe(LoaderCircle)
    expect(view.button.disabled).toBe(true)
    expect(view.button['aria-busy']).toBe(true)
  })
})
