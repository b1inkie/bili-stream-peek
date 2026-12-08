import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { readFileSync } from 'node:fs'
import type { ReactElement } from 'react'
import type { AudienceMember, AudienceSnapshot } from '../src/shared/audience'

const hooks = vi.hoisted(() => ({ values: [] as any[], refs: [] as { current: any }[], state: 0, ref: 0,
  effects: [] as { callback: () => void | (() => void); deps?: unknown[] }[], layouts: [] as { callback: () => void; deps?: unknown[] }[] }))
vi.mock('react', async original => ({ ...await original<typeof import('react')>(),
  useState: (initial: unknown) => { const index = hooks.state++; if (!(index in hooks.values)) hooks.values[index] = initial; return [hooks.values[index], (value: any) => { hooks.values[index] = typeof value === 'function' ? value(hooks.values[index]) : value }] },
  useRef: (current: unknown) => { const index = hooks.ref++; hooks.refs[index] ||= { current }; return hooks.refs[index] },
  useEffect: (callback: () => void | (() => void), deps?: unknown[]) => hooks.effects.push({ callback, deps }),
  useLayoutEffect: (callback: () => void, deps?: unknown[]) => hooks.layouts.push({ callback, deps }), useId: () => 'audience-test'
}))
vi.mock('react-dom', () => ({ createPortal: (content: unknown) => content }))
import { AudienceControl, AudienceDetails, AudienceRow } from '../src/renderer/src/AudienceControl'
import { Hint, IconButton } from '../src/renderer/src/ui'

type Element = ReactElement<any>
const nodes = (element: Element): Element[] => [element, ...[element.props.children].flat(Infinity).filter(child => child && typeof child === 'object').flatMap(nodes)]
function text(element: any): string { if (!element || typeof element === 'boolean') return ''; return typeof element === 'object' ? [element.props?.children].flat(Infinity).map(text).join('') : String(element) }
const member: AudienceMember = { rank: 1, nickname: '很长的公开昵称不是HTML<b>', uid: '123', score: '100000', wealthLevel: 37,
  medal: { name: '粉丝牌', level: 30, targetUid: '456', lit: true, intimacy: '3456' }, guardLevel: 3, guardExpiry: '2027-01-01 23:59:59', officialTitle: null, hasHeadFrame: false, mystery: false }
const snapshot: AudienceSnapshot = { roomId: '6', anchorUid: '456', total: 1001, members: [member], fetchedAt: 1 }
const list = vi.fn()
const events = new Map<string, (event: any) => void>()
const frames = new Map<number, () => void>()
let nextFrame = 0
class FakeNode {}
let active: any, button: any, panel: any, scroll: any, item: any
let effects: (void | (() => void))[], layouts: (void | (() => void))[], effectDeps: (unknown[] | undefined)[], layoutDeps: (unknown[] | undefined)[]
const rect = (left: number, top: number, width: number, height: number) => ({ left, top, width, height, right: left + width, bottom: top + height })
function render(roomId = '6') {
  hooks.state = 0; hooks.ref = 0; hooks.effects = []; hooks.layouts = []
  const tree = AudienceControl({ roomId, roomName: '测试主播' }) as Element
  const elements = nodes(tree), trigger = elements.find(element => element.type === IconButton && element.props.className === 'audience-trigger')!
  trigger.props.ref.current = button
  const popup = elements.find(element => element.props.className === 'audience-panel')
  if (popup) popup.props.ref.current = panel
  for (const [index, layout] of hooks.layouts.entries()) {
    if (!layoutDeps[index] || layout.deps?.some((value, i) => !Object.is(value, layoutDeps[index]?.[i]))) {
      layouts[index]?.(); layouts[index] = layout.callback(); layoutDeps[index] = layout.deps
    }
  }
  for (const [index, effect] of hooks.effects.entries()) {
    if (!effectDeps[index] || effect.deps?.some((value, i) => !Object.is(value, effectDeps[index]?.[i]))) {
      effects[index]?.(); effects[index] = effect.callback(); effectDeps[index] = effect.deps
    }
  }
  return { trigger: trigger.props, panel: popup?.props, elements, closeButton: elements.find(element => element.type === IconButton && element.props.label === '关闭观众列表')?.props,
    rows: elements.filter(element => element.type === AudienceRow), region: elements.find(element => element.props.className === 'audience-scroll')?.props }
}
function flushOpeningFocus() { for (const [id, callback] of [...frames]) { frames.delete(id); callback() } }
function open(detail = 1, flushFocus = true) {
  let view = render(); active = button; view.trigger.onPointerDown({ preventDefault: vi.fn() }); view.trigger.onClick({ detail }); view = render()
  if (flushFocus) flushOpeningFocus()
  return view
}
async function settle() { for (let count = 0; count < 20; count++) await Promise.resolve() }
const key = (name: string, extra = {}) => ({ key: name, defaultPrevented: false, preventDefault: vi.fn(), stopPropagation: vi.fn(), ...extra })
beforeEach(() => {
  vi.useFakeTimers(); hooks.values = []; hooks.refs = []; hooks.state = 0; hooks.ref = 0; hooks.effects = []; hooks.layouts = []
  effects = []; layouts = []; effectDeps = []; layoutDeps = []; frames.clear(); nextFrame = 0; events.clear(); list.mockReset(); list.mockResolvedValue({ ok: true, data: snapshot })
  active = null
  button = Object.assign(new FakeNode(), { dataset: {}, contains: (target: unknown) => target === button, focus: vi.fn(() => { active = button }), getBoundingClientRect: () => rect(300, 500, 26, 26) })
  scroll = Object.assign(new FakeNode(), { focus: vi.fn(() => { active = scroll }) })
  item = Object.assign(new FakeNode(), { closest: () => ({}) })
  panel = Object.assign(new FakeNode(), { focus: vi.fn(() => { active = panel }), contains: (target: unknown) => target === panel || target === scroll || target === item,
    getBoundingClientRect: () => rect(0, 0, 400, 440), querySelector: () => scroll })
  vi.stubGlobal('Node', FakeNode)
  vi.stubGlobal('window', { peek: { audience: { list } }, innerWidth: 900, innerHeight: 700,
    addEventListener: (name: string, callback: (event: any) => void) => events.set('window:' + name, callback), removeEventListener: (name: string) => events.delete('window:' + name) })
  vi.stubGlobal('document', { body: {}, get activeElement() { return active }, addEventListener: (name: string, callback: (event: any) => void) => events.set(name, callback), removeEventListener: (name: string) => events.delete(name) })
  vi.stubGlobal('requestAnimationFrame', (callback: () => void) => { frames.set(++nextFrame, callback); return nextFrame })
  vi.stubGlobal('cancelAnimationFrame', (id: number) => frames.delete(id))
})
afterEach(() => { layouts.forEach(cleanup => cleanup?.()); effects.forEach(cleanup => cleanup?.()); vi.useRealTimers(); vi.unstubAllGlobals() })

describe('观众条目遵循已确认静态设计', () => {
  it('排名、蓝荣耀、粉粉丝牌、昵称、右侧贡献值，行可聚焦且详情共用Hint，不加载头像', () => {
    const row = AudienceRow({ member, anchorUid: '456' }) as Element
    expect(row.type).toBe(Hint)
    expect(row.props).toMatchObject({ side: 'right', showOnFocus: true, delayDuration: 200, className: 'audience-detail-tooltip' })
    const li = row.props.children
    expect(li.type).toBe('li'); expect(li.props.tabIndex).toBe(0)
    expect(li.props.children.map((child: Element) => child.props.className.trim())).toEqual(['audience-rank', 'audience-level audience-wealth', 'audience-level audience-medal', 'audience-nickname', 'audience-score'])
    expect(li.props.children.map((child: Element) => child.props.children)).toEqual([1, 37, 30, member.nickname, '100,000'])
    expect(nodes(row).some(element => element.type === 'img' || element.props.dangerouslySetInnerHTML)).toBe(false)
    const detail = text(AudienceDetails({ member, anchorUid: '456' }))
    for (const expected of ['123', '本房间主播', '粉丝牌 · 30 级', '100,000', '舰长', '大航海到期时间', '2027-01-01 23:59:59']) expect(detail).toContain(expected)
    expect(detail).not.toContain('接口原值')
    expect(detail).not.toContain('平台到期时间')
    expect(text(AudienceDetails({ member, anchorUid: '789' }))).toContain('其他主播 · UID 456')
  })
  it('缺失牌子和等级用占位，零贡献保留，不声称一定无权益', () => {
    const missing = { ...member, medal: null, wealthLevel: null, guardLevel: null, guardExpiry: null, score: '0' }
    const row = AudienceRow({ member: missing, anchorUid: '456' }) as Element
    expect(row.props.children.props.children[1].props.children).toBe('—')
    expect(row.props.children.props.children[2].props.className).toContain('is-empty')
    expect(row.props.children.props.children[4].props.children).toBe('0')
    expect(row.props.children.props.children[4].props.className).toContain('is-zero')
    expect(text(AudienceDetails({ member: missing, anchorUid: '456' }))).toContain('未返回不等于没有')
  })
})

describe('显式观众列表弹层和焦点', () => {
  it('挂载不请求；点击只读快照，打开聚焦可滚动区域；标题显示总人数而非条数，鼠标移开不消失', async () => {
    expect(render().panel).toBeUndefined(); expect(list).not.toHaveBeenCalled()
    open(); await settle(); const view = render()
    expect(list).toHaveBeenCalledExactlyOnceWith('6')
    expect(view.panel).toMatchObject({ role: 'dialog', 'aria-modal': 'false', 'data-shortcut-native': true })
    expect(active).toBe(scroll)
    expect(scroll.focus).toHaveBeenCalledWith({ preventScroll: true })
    expect(view.panel.style).toEqual({ left: 300, top: 54 })
    expect(text(view.elements.find(element => element.props.className === 'audience-total'))).toBe('总人数 1,001')
    expect(text(view.elements.find(element => element.props.className === 'audience-caption'))).toContain('显示 1 / 最多 100 条')
    expect(view.rows).toHaveLength(1)
    expect(view.panel.onPointerLeave).toBeUndefined()
    expect(view.region).toMatchObject({ role: 'region', tabIndex: 0 })
    vi.advanceTimersByTime(60000)
    expect(render().panel).toBeDefined(); expect(list).toHaveBeenCalledTimes(1)
  })
  it('渲染端也最多100条，平台没有total不拿实际条数冒充；0人/缺少接口/失败明确展示', async () => {
    list.mockResolvedValueOnce({ ok: true, data: { ...snapshot, total: null, members: Array.from({ length: 120 }, (_, index) => ({ ...member, uid: String(index + 1), rank: index + 1 })) } })
    open(); await settle()
    expect(render().rows).toHaveLength(100)
    expect(text(render().elements.find(element => element.props.className === 'audience-total'))).toBe('总人数暂不可用')
    render().closeButton.onClick(); render()
    list.mockResolvedValueOnce({ ok: true, data: { ...snapshot, total: 0, members: [] } })
    open(); await settle()
    expect(text(render().elements.find(element => element.props.className === 'audience-total'))).toBe('总人数 0')
    expect(text(render().elements.find(element => element.props.className === 'audience-empty'))).toContain('暂未返回')
    render().closeButton.onClick(); render()
    list.mockRejectedValueOnce(new Error('network'))
    open(); await settle()
    expect(text(render().elements.find(element => element.props.role === 'alert'))).toContain('加载失败')
    render().closeButton.onClick(); render()
    vi.stubGlobal('window', { ...window, peek: {} })
    open()
    expect(text(render().elements.find(element => element.props.role === 'alert'))).toContain('Portkeeper')
  })
  it.each([0, 1])('打开后自动交接焦点，不需先点列表；外部聚焦立即收起且不抢回焦点（点击detail=%i）', detail => {
    const view = open(detail, false)
    expect(active).toBe(button)
    expect(scroll.focus).not.toHaveBeenCalled()
    // 入口click的最后一次focus不会抢在动画帧之前把刚展开的列表关闭。
    events.get('focusin')!({ target: button })
    expect(render().panel).toBeDefined()
    flushOpeningFocus()
    expect(scroll.focus).toHaveBeenCalledExactlyOnceWith({ preventScroll: true })
    expect(active).toBe(scroll)
    expect(view.panel.onFocusCapture).toBeDefined()
    // 不依赖用户再点一次，也不依赖列表内部能否发出React blur事件。
    const outside = new FakeNode(); active = outside
    events.get('focusin')!({ target: outside })
    expect(render().panel).toBeUndefined()
    expect(active).toBe(outside)
    expect(button.focus).not.toHaveBeenCalled()
    expect(frames.size).toBe(0)
  })
  it('自动聚焦前关闭/切换到外部目标会取消待执行帧，不延迟抢回焦点；卸载也清理', () => {
    let view = open(1, false)
    expect(frames.size).toBe(1)
    view.closeButton.onClick(); render()
    expect(frames.size).toBe(0)
    flushOpeningFocus(); expect(scroll.focus).not.toHaveBeenCalled()
    view = open(1, false)
    const outside = new FakeNode(); active = outside
    events.get('focusin')!({ target: outside })
    flushOpeningFocus()
    expect(render().panel).toBeUndefined(); expect(active).toBe(outside)
    open(1, false)
    expect(frames.size).toBe(1)
    layouts.forEach(cleanup => cleanup?.()); layouts = []
    effects.forEach(cleanup => cleanup?.()); effects = []
    expect(frames.size).toBe(0); expect(events.size).toBe(0)
  })
  it('内部先取得焦点就不再次改焦点；滚动区缺失时回退聚焦弹层，内部focusin不关闭', () => {
    open(1, false)
    active = item; events.get('focusin')!({ target: item })
    flushOpeningFocus()
    expect(active).toBe(item); expect(scroll.focus).not.toHaveBeenCalled()
    expect(render().panel).toBeDefined()
    render().closeButton.onClick(); render()
    panel.querySelector = () => null
    open(1, false); flushOpeningFocus()
    expect(panel.focus).toHaveBeenCalledExactlyOnceWith({ preventScroll: true })
    events.get('focusin')!({ target: panel })
    expect(render().panel).toBeDefined()
    active = scroll; events.get('focusin')!({ target: scroll })
    expect(render().panel).toBeDefined()
    active = button; events.get('focusin')!({ target: button })
    expect(render().panel).toBeUndefined()
  })
  it('焦点在行、滚动区域内移动不收起，空relatedTarget重查真实焦点；离开或Tab出去收起不抢外部焦点', () => {
    let view = open()
    active = item; view.panel.onBlurCapture({ relatedTarget: item })
    expect(render().panel).toBeDefined()
    view.panel.onBlurCapture({ relatedTarget: null }); vi.advanceTimersByTime(0)
    expect(render().panel).toBeDefined()
    active = new FakeNode()
    view.panel.onBlurCapture({ relatedTarget: null }); vi.advanceTimersByTime(0)
    expect(render().panel).toBeUndefined(); expect(button.focus).not.toHaveBeenCalled()
    view = open(); const tab = key('Tab'); view.panel.onKeyDown(tab)
    expect(tab.preventDefault).not.toHaveBeenCalled()
    active = new FakeNode(); view.panel.onBlurCapture({ relatedTarget: active })
    expect(render().panel).toBeUndefined(); expect(button.focus).not.toHaveBeenCalled()
  })
  it('内部滚动/行点击不关闭，外部点击/画布滚动/失去窗口焦点关闭；再次点入口切换而非重新开启', () => {
    let view = open()
    events.get('scroll')!({ target: scroll }); events.get('pointerdown')!({ target: item })
    expect(render().panel).toBeDefined()
    const event = { target: new FakeNode(), preventDefault: vi.fn(), stopPropagation: vi.fn() }
    view.trigger.onPointerDown(event)
    expect(event.preventDefault).toHaveBeenCalledTimes(1)
    view.trigger.onClick({ detail: 1 })
    expect(render().panel).toBeUndefined()
    view = open(); active = new FakeNode(); events.get('pointerdown')!({ target: active })
    expect(render().panel).toBeUndefined(); expect(button.focus).not.toHaveBeenCalled()
    for (const event of ['scroll', 'window:blur', 'window:resize']) {
      open(); events.get(event)!({ target: new FakeNode() }); expect(render().panel).toBeUndefined()
    }
  })
  it('Esc/关闭恢复按钮焦点，其他按键不触发卡片快捷键；内部空白可重新聚焦滚动区，不启动卡片拖动', () => {
    let view = open(0)
    for (const value of [' ', 'ArrowDown', 'PageDown']) { const event = key(value); view.panel.onKeyDown(event); expect(event.stopPropagation).toHaveBeenCalled(); expect(event.preventDefault).not.toHaveBeenCalled() }
    const escape = key('Escape'); view.panel.onKeyDown(escape)
    expect(escape.preventDefault).toHaveBeenCalled(); expect(render().panel).toBeUndefined()
    expect(button.dataset.panelInput).toBe('keyboard')
    expect(button.dataset.focusReturn).toBeUndefined()
    expect(active).toBe(button)
    view = open(); view.closeButton.onClick(); expect(render().panel).toBeUndefined()
    expect(button.dataset.focusReturn).toBe('pointer')
    view = open()
    const blank = { closest: () => null }, event = { target: blank, preventDefault: vi.fn(), stopPropagation: vi.fn() }
    view.panel.onPointerDown(event); expect(event.preventDefault).toHaveBeenCalled(); expect(active).toBe(scroll)
    view.region.onPointerDown({ target: blank, currentTarget: scroll })
    expect(active).toBe(scroll)
    view.panel.onMouseDown(event); expect(event.stopPropagation).toHaveBeenCalledTimes(2)
  })
  it('关闭后晚到请求不重开/不填充旧名单，重开得到新的快照；卸载清计时和全局监听', async () => {
    let finish!: (result: unknown) => void
    list.mockImplementationOnce(() => new Promise(resolve => { finish = resolve }))
    let view = open(); view.closeButton.onClick(); render()
    list.mockResolvedValueOnce({ ok: true, data: { ...snapshot, total: 2, members: [{ ...member, nickname: '新快照' }] } })
    open(); await settle()
    finish({ ok: true, data: snapshot }); await settle()
    expect(render().rows[0].props.member.nickname).toBe('新快照')
    expect(text(render().elements.find(element => element.props.className === 'audience-total'))).toBe('总人数 2')
    view = render(); active = new FakeNode(); view.panel.onBlurCapture({ relatedTarget: null })
    effects.forEach(cleanup => cleanup?.()); effects = []
    expect(events.size).toBe(0)
    expect(vi.getTimerCount()).toBe(0)
  })
  it('弹层和行遵循主题与已定稿布局，可滚动不溢出，详情不拦焦点；不嵌入浏览器或外部头像', () => {
    const css = readFileSync('src/renderer/src/styles.css', 'utf8')
    expect(css).toMatch(/\.audience-panel \{[^}]*position: fixed;[^}]*max-width: calc\(100vw - 16px\);[^}]*height: min\(440px, calc\(100vh - 16px\)\)/)
    expect(css).toMatch(/\.audience-scroll \{[^}]*min-height: 0;[^}]*overflow: auto;[^}]*overscroll-behavior: contain;/)
    expect(css).toMatch(/\.audience-wealth \{[^}]*border-radius: 4px/)
    expect(css).toMatch(/\.audience-medal \{[^}]*border-radius: 8px/)
    expect(css).toMatch(/\.audience-nickname \{[^}]*text-overflow: ellipsis/)
    expect(css).toMatch(/\.audience-score \{[^}]*text-align: right/)
    expect(css).toContain(".live-tile:has(.audience-trigger[aria-expanded='true']) .tile-chrome")
  })
})
