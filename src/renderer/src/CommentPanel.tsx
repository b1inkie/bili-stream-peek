import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react'
import { Blend, MessageSquareText, PanelRightClose, PanelRightOpen, Pin, PinOff, Type } from 'lucide-react'
import type { DanmakuMessage, DanmakuMode } from '../../shared/danmaku'
import type { CommentPreferences } from '../../shared/danmaku-preferences'
import { VerticalSliderControl } from './VerticalSliderControl'
import { Button, Hint, IconButton } from './ui'
import { renderDanmakuBody, renderDanmakuMessageHint } from './DanmakuBody'

/** 只控制显示；渐隐不停止弹幕接收，不让新消息延长常显时间。 */
export function CommentPanel({ roomId, messages, preferences, reveal, paused, phase, mode = 'guest', error, onPreferences, hasEarlier = false, loadingEarlier = false, historyError = '', onLoadEarlier, composer, receiving = true, onVisibilityChange, sending = false }: {
  roomId: string; messages: DanmakuMessage[]; preferences: CommentPreferences; reveal: number; paused: boolean;
  phase: 'connecting' | 'connected' | 'error'; mode?: DanmakuMode; error: string; onPreferences: (patch: Partial<CommentPreferences>) => void
  hasEarlier?: boolean; loadingEarlier?: boolean; historyError?: string; onLoadEarlier?: () => void | Promise<void>
  composer?: ReactNode; receiving?: boolean; onVisibilityChange?: (visible: boolean) => void; sending?: boolean
}) {
  const [visible, setVisible] = useState(true)
  const [interacting, setInteracting] = useState(false)
  const [activeSlider, setActiveSlider] = useState<'duration' | 'opacity' | 'font' | null>(null)
  const [composing, setComposing] = useState(false)
  const [controlsVisible, setControlsVisible] = useState(true)
  const inside = preferences.placement === 'inside'
  const controlsHidden = inside && !controlsVisible && !interacting && !composing && !sending && activeSlider === null
  const sliderVisibility = (name: 'duration' | 'opacity' | 'font', open: boolean) => setActiveSlider(current => open ? name : current === name ? null : current)
  const pointerInside = useRef(false), focusInside = useRef(false)
  const inputMode = useRef<'pointer' | 'keyboard'>('keyboard')
  const list = useRef<HTMLDivElement>(null), follow = useRef(true)
  const prepend = useRef<{ firstId: number | undefined; top?: number; scrollHeight: number; scrollTop: number } | undefined>(undefined)
  const placementScroll = useRef<number | undefined>(undefined)
  useLayoutEffect(() => {
    if (placementScroll.current === undefined || !list.current) return
    list.current.scrollTop = placementScroll.current
    placementScroll.current = undefined
  }, [inside])
  const requestEarlier = () => {
    if (!list.current || loadingEarlier || !onLoadEarlier) return
    follow.current = false
    const firstId = messages[0]?.id
    const top = firstId === undefined ? undefined : list.current.querySelector<HTMLElement>(`[data-message-id="${firstId}"]`)?.getBoundingClientRect().top
    prepend.current = { firstId, top, scrollHeight: list.current.scrollHeight, scrollTop: list.current.scrollTop }
    void onLoadEarlier()
  }
  useLayoutEffect(() => {
    const element = list.current, anchor = prepend.current
    if (!element || !anchor || messages[0]?.id === anchor.firstId) return
    const currentTop = anchor.firstId === undefined ? undefined : element.querySelector<HTMLElement>(`[data-message-id="${anchor.firstId}"]`)?.getBoundingClientRect().top
    element.scrollTop = anchor.top !== undefined && currentTop !== undefined ? element.scrollTop + currentTop - anchor.top : anchor.scrollTop + Math.max(0, element.scrollHeight - anchor.scrollHeight)
    prepend.current = undefined
  }, [messages])
  useEffect(() => { if (historyError) prepend.current = undefined }, [historyError])
  useEffect(() => {
    setVisible(true)
    if (preferences.pinned || interacting || composing || sending || inside && activeSlider !== null) return
    const timer = setTimeout(() => setVisible(false), preferences.hideAfter * 1000)
    return () => clearTimeout(timer)
  }, [preferences.pinned, interacting, composing, sending, inside, preferences.hideAfter, activeSlider, reveal])
  useEffect(() => {
    setControlsVisible(true)
    if (!inside || interacting || composing || sending || activeSlider !== null) return
    const timer = setTimeout(() => setControlsVisible(false), 1000)
    return () => clearTimeout(timer)
  }, [inside, interacting, composing, sending, activeSlider, reveal])
  useEffect(() => { if (!visible) setActiveSlider(null) }, [visible])
  const visibilityCallback = useRef(onVisibilityChange); visibilityCallback.current = onVisibilityChange
  useEffect(() => { visibilityCallback.current?.(visible) }, [visible])
  useEffect(() => {
    if (follow.current && list.current) list.current.scrollTop = list.current.scrollHeight
  }, [messages, preferences.fontSize, visible])
  const updateInteraction = () => setInteracting(pointerInside.current || focusInside.current)
  const empty = !receiving ? '弹幕接收已关闭，仍可发送' : paused ? '视频已暂停，弹幕接收已停止' : phase === 'error' ? error : phase === 'connecting' ? '正在连接弹幕…' : '等待弹幕…'
  return <section className={`comment-panel ${inside ? 'is-inside' : 'is-outside'} ${visible ? 'is-visible' : 'is-hidden'}`} data-controls-hidden={controlsHidden} aria-label={`直播间 ${roomId} 的弹幕评论`} inert={!visible} aria-hidden={!visible}
    style={{ '--comment-background-opacity': preferences.opacity / 100, '--comment-font-size': `${preferences.fontSize}px` } as CSSProperties}
    onPointerEnter={() => { pointerInside.current = true; updateInteraction() }} onPointerLeave={() => { pointerInside.current = false; updateInteraction() }}
    onPointerDownCapture={() => { inputMode.current = 'pointer'; focusInside.current = false; updateInteraction() }}
    onPointerDown={event => event.stopPropagation()} onMouseDown={event => event.stopPropagation()}
    onKeyDownCapture={() => { inputMode.current = 'keyboard'; focusInside.current = true; updateInteraction() }}
    onFocusCapture={() => { focusInside.current = inputMode.current === 'keyboard'; updateInteraction() }} onBlurCapture={event => {
      if (event.relatedTarget instanceof Node && event.currentTarget.contains(event.relatedTarget)) return
      focusInside.current = false; updateInteraction()
    }}>
    <header className="comment-panel-heading" inert={controlsHidden} aria-hidden={controlsHidden}>
      <span className="comment-panel-title"><MessageSquareText size={14} /><strong>弹幕</strong>{mode === 'guest' && <span className="comment-guest-mode">游客模式</span>}</span>
      <div className="comment-panel-toolbar" role="toolbar" aria-label={`弹幕外观 ${roomId}`}>
        <VerticalSliderControl open={visible && !controlsHidden && activeSlider === 'duration'} onOpenChange={open => sliderVisibility('duration', open)} label={preferences.pinned ? '取消固定弹幕面板常显' : '固定弹幕面板常显'} sliderLabel="未固定时显示时长" value={preferences.hideAfter} min={1} max={60} suffix="秒" pressed={preferences.pinned}
          icon={preferences.pinned ? <Pin size={14} /> : <PinOff size={14} />} onClick={() => onPreferences({ pinned: !preferences.pinned })} onChange={hideAfter => onPreferences({ hideAfter })} />
        <VerticalSliderControl open={visible && !controlsHidden && activeSlider === 'opacity'} onOpenChange={open => sliderVisibility('opacity', open)} label="弹幕背景透明度" sliderLabel="背景透明度" value={100 - preferences.opacity} min={0} max={100} suffix="%" icon={<Blend size={14} />} onChange={transparency => onPreferences({ opacity: 100 - transparency })} />
        <VerticalSliderControl open={visible && !controlsHidden && activeSlider === 'font'} onOpenChange={open => sliderVisibility('font', open)} label="弹幕字体大小" sliderLabel="字体大小" value={preferences.fontSize} min={10} max={28} suffix="px" icon={<Type size={15} />} onChange={fontSize => onPreferences({ fontSize })} />
        <IconButton label={inside ? '移到画面外侧' : '移入画面右侧'} className={`comment-placement-toggle ${inside ? 'is-active' : ''}`} aria-pressed={inside} hintDelayDuration={150}
          onClick={() => { placementScroll.current = list.current?.scrollTop; setActiveSlider(null); onPreferences({ placement: inside ? 'outside' : 'inside' }) }}>
          {inside ? <PanelRightClose size={15} /> : <PanelRightOpen size={15} />}
        </IconButton>
      </div>
    </header>
    <div ref={list} className="comment-panel-messages" tabIndex={0} role="region" aria-label="弹幕消息列表" onScroll={event => {
      const element = event.currentTarget
      follow.current = element.scrollHeight - element.scrollTop - element.clientHeight < 30
    }} onKeyDown={event => {
      if ([' ', 'ArrowUp', 'ArrowDown', 'PageUp', 'PageDown', 'Home', 'End'].includes(event.key)) event.stopPropagation()
    }}>
      {hasEarlier && <div className="comment-history-control"><Button variant="ghost" disabled={loadingEarlier} onClick={requestEarlier}>{loadingEarlier ? '加载中…' : '加载更早'}</Button></div>}
      {!!historyError && <p className="comment-history-error" role="status">{historyError}</p>}
      {messages.length ? messages.map(message => <Hint key={message.id} label={renderDanmakuMessageHint(message)} side="left" delayDuration={200} showOnFocus className={message.emotes?.length ? 'danmaku-emote-hint' : ''} disabled={!visible}><div className="comment-message" data-message-id={message.id} tabIndex={0}><span className="comment-username">{message.username || '匿名用户'}</span><span className="comment-text">{renderDanmakuBody(message, 'comments')}</span></div></Hint>) : <p className="comment-panel-empty">{empty}</p>}
      {inside && !!messages.length && (paused || phase === 'error') && <p className="comment-panel-notice" role="status">{empty}</p>}
    </div>
    {!inside && !!messages.length && (paused || phase === 'error') && <p className="comment-panel-notice" role="status">{empty}</p>}
    {composer && <div className="comment-panel-composer" inert={controlsHidden} aria-hidden={controlsHidden} onFocusCapture={() => setComposing(true)} onBlurCapture={event => { if (!(event.relatedTarget instanceof Node) || !event.currentTarget.contains(event.relatedTarget)) setComposing(false) }}>{composer}</div>}
  </section>
}
