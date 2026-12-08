import { useEffect, useRef, useState, type CSSProperties } from 'react'
import { createPortal } from 'react-dom'
import { Captions, CaptionsOff, MessageSquarePlus } from 'lucide-react'
import { IconButton } from './ui'
import { scheduleDanmaku, type DanmakuFlight } from '../../shared/danmaku-layout'
import type { DanmakuHistory, DanmakuMessage, DanmakuMode } from '../../shared/danmaku'
import { resolveCommentPreferences, type CommentPreferences, type DanmakuStyle } from '../../shared/danmaku-preferences'
import { CommentPanel } from './CommentPanel'
import { useRoomEntries } from './room-entry-state'
import { DanmakuComposer } from './DanmakuComposer'
import { emptyDanmakuHistoryView, mergeDanmakuMessages, restoreDanmakuHistoryView } from './danmaku-history-view'
import { useDanmakuDrafts } from './danmaku-drafts'
import { renderDanmakuBody } from './DanmakuBody'

/** 接收与显式发送入口分离，打开输入区不接收弹幕、不播放或进房。 */
export function DanmakuControl({ roomId, roomName = roomId, enabled, paused, surface, onToggle, style = 'comments', commentPreferences, onCommentPreferences }: {
  roomId: string; roomName?: string; enabled: boolean; paused: boolean; surface: HTMLElement | null; onToggle: () => void;
  style?: DanmakuStyle; commentPreferences?: CommentPreferences; onCommentPreferences?: (patch: Partial<CommentPreferences>) => void
}) {
  const [phase, setPhase] = useState<'connecting' | 'connected' | 'error'>('connecting')
  const [error, setError] = useState('')
  const [flights, setFlights] = useState<DanmakuFlight[]>([])
  const [messages, setMessages] = useState<DanmakuMessage[]>([])
  const [hasEarlier, setHasEarlier] = useState(false)
  const [loadingEarlier, setLoadingEarlier] = useState(false)
  const [historyError, setHistoryError] = useState('')
  const earlierRequest = useRef<(() => Promise<void>) | undefined>(undefined)
  const historyView = useRef(emptyDanmakuHistoryView(roomId))
  const [reveal, setReveal] = useState(0)
  const [mode, setMode] = useState<DanmakuMode>('guest')
  const entered = useRoomEntries(state => state.entries[roomId]?.phase === 'entered')
  const displayMode = paused || !enabled ? entered ? 'account' : 'guest' : mode
  const sending = useDanmakuDrafts(state => state.drafts[roomId]?.sending ?? false)
  const currentStyle = useRef(style)
  currentStyle.current = style
  const [sendOpen, setSendOpen] = useState(false)
  const [sendFocus, setSendFocus] = useState(0)
  const sendTrigger = useRef<HTMLButtonElement>(null), sendPanel = useRef<HTMLDivElement>(null)
  const closeSend = (restore = false) => {
    setSendOpen(false)
    if (restore) sendTrigger.current?.focus({ preventScroll: true })
  }
  const openSend = () => { setSendOpen(true); setSendFocus(value => value + 1); setReveal(value => value + 1) }
  useEffect(() => {
    setFlights([]); setError(''); setPhase('connecting')
    setLoadingEarlier(false); setHistoryError('')
    // 接收状态变化不能先清空评论；同一房间保留已显示的今日记录和已翻到的历史页。
    if (historyView.current.roomId !== roomId) {
      historyView.current = emptyDanmakuHistoryView(roomId)
      setMessages([]); setHasEarlier(false)
    }
    if (!enabled || !surface) return
    const api = window.peek.danmaku
    if (!api || typeof api.history !== 'function') { setPhase('error'); setError('弹幕接口尚未更新，请通过 Portkeeper 重启此实例'); return }
    let cancelled = false, subscription: string | undefined, timer: ReturnType<typeof setTimeout> | undefined, cursor = historyView.current.cursor
    let earliest = historyView.current.messages[0]?.id, loading = false, historyDay = historyView.current.day
    const restore = async () => {
      const result = await api.history(roomId)
      if (cancelled) return false
      if (!result.ok) throw new Error('history unavailable')
      const history: DanmakuHistory = result.data
      historyView.current = restoreDanmakuHistoryView(historyView.current, history)
      const view = historyView.current
      cursor = history.cursor; earliest = view.messages[0]?.id; historyDay = history.day
      setMessages(view.messages); setHasEarlier(view.hasEarlier); setHistoryError(history.storageError ?? '')
      return true
    }
    const loadEarlier = async () => {
      if (cancelled || loading || earliest === undefined) return
      loading = true; setLoadingEarlier(true); setHistoryError('')
      try {
        const result = await api.history(roomId, earliest)
        if (cancelled) return
        if (!result.ok) throw new Error('history unavailable')
        if (historyDay !== result.data.day) { await restore(); return }
        const messages = mergeDanmakuMessages(result.data.messages, historyView.current.messages)
        historyView.current = { ...historyView.current, messages, hasEarlier: result.data.hasMore }
        earliest = messages[0]?.id
        setMessages(messages); setHasEarlier(result.data.hasMore)
      } catch { if (!cancelled) setHistoryError('更早弹幕加载失败，请重试') }
      finally { loading = false; if (!cancelled) setLoadingEarlier(false) }
    }
    earlierRequest.current = loadEarlier
    let width = Math.max(1, surface.clientWidth), height = surface.clientHeight
    let ready = Array(Math.max(1, Math.min(8, Math.floor((height - 86) / 25)))).fill(0) as number[]
    const canvas = document.createElement('canvas'), measure = canvas.getContext('2d')
    if (measure) measure.font = '500 15px "Segoe UI", "Microsoft YaHei UI", sans-serif'
    const resize = new ResizeObserver(() => {
      width = Math.max(1, surface.clientWidth); height = surface.clientHeight
      ready = Array(Math.max(1, Math.min(8, Math.floor((height - 86) / 25)))).fill(0)
      setFlights([])
    })
    resize.observe(surface)
    const fail = (message: string) => {
      if (cancelled) return
      setPhase('error'); setError(message); setFlights([])
      if (subscription) void api.stop(subscription).catch(() => {})
    }
    const read = async () => {
      if (cancelled || !subscription) return
      try {
        const result = await api.read(subscription, cursor)
        if (cancelled) return
        if (!result.ok) { fail(result.error); return }
        const batch = result.data
        setPhase(batch.phase); setMode(batch.mode); cursor = batch.cursor
        setHistoryError(batch.storageError ?? '')
        // 来源切换只更新模式；已收到的评论和正在滚动的弹幕继续保留，不回放、不重置轨道。
        setError(batch.phase === 'error' ? batch.error || '弹幕已断开，请关闭后重新开启' : '')
        if (batch.phase === 'error') setFlights([])
        const now = Date.now()
        if (batch.reset) {
          await restore(); if (cancelled) return
          setFlights([]); ready.fill(0)
        } else if (batch.messages.length) {
          const messages = mergeDanmakuMessages(historyView.current.messages, batch.messages)
          historyView.current = { ...historyView.current, messages, cursor }
          earliest = messages[0]?.id
          setMessages(messages)
        }
        if (batch.phase !== 'error' && !batch.reset) {
          const next = currentStyle.current === 'overlay' ? scheduleDanmaku(batch.messages, ready, width, now, text => measure?.measureText(text).width ?? text.length * 15) : []
          setFlights(previous => currentStyle.current === 'overlay' ? [...previous.filter(item => item.expiresAt > now), ...next].slice(-80) : [])
        }
        timer = setTimeout(() => { void read() }, 400)
      } catch { fail('弹幕读取失败，请关闭后重新开启') }
    }
    const begin = async () => {
      // 先恢复缓存并取得cursor，再建立接收订阅；缓存不作为新滚动弹幕回放。
      try { if (!await restore() || cancelled || paused) return }
      catch { if (!cancelled) setHistoryError('本地弹幕历史恢复失败，原文件已保留；请重新打开重试'); return }
      try {
        const result = await api.start(roomId)
        if (!result.ok) { fail(result.error); return }
        subscription = result.data
        if (cancelled) { void api.stop(subscription).catch(() => {}); return }
        void read()
      } catch { fail('弹幕连接失败，请关闭后重新开启') }
    }
    void begin()
    return () => { cancelled = true; clearTimeout(timer); resize.disconnect(); if (earlierRequest.current === loadEarlier) earlierRequest.current = undefined; if (subscription) void api.stop(subscription).catch(() => {}) }
  }, [roomId, enabled, paused, surface])
  useEffect(() => { setFlights([]) }, [style])
  useEffect(() => {
    if (!sendOpen) return
    const outside = (event: PointerEvent) => {
      if (!(event.target instanceof Node) || sendPanel.current?.contains(event.target) || sendTrigger.current?.contains(event.target)) return
      if ((event.target as Element).closest?.('[role="dialog"],.modal-overlay')) return
      if (style === 'comments' && (event.target as Element).closest?.('.comment-panel')) return
      closeSend()
    }
    const dismiss = () => closeSend()
    document.addEventListener('pointerdown', outside, true)
    window.addEventListener('blur', dismiss)
    return () => { document.removeEventListener('pointerdown', outside, true); window.removeEventListener('blur', dismiss) }
  }, [sendOpen, style])
  const state = !enabled ? '未进房时使用游客弹幕，进房后使用该房间账号；平台仍可感知连接' : paused ? '视频已暂停，弹幕接收已停止；不退出账号会话' : phase === 'error' ? error : phase === 'connecting' ? '正在连接弹幕' : displayMode === 'guest' ? '游客弹幕已连接，不代表已进入直播间' : '使用当前进房账号的认证弹幕连接'
  return <>
    <IconButton label={`${enabled ? '关闭' : '开启'}弹幕 ${roomId}`} hint={<span>{enabled ? '关闭弹幕' : '开启弹幕'}<br />{state}{style === 'comments' && <><br />悬停或聚焦此按钮可重新显示评论列表</>}</span>} className={`danmaku-trigger ${enabled ? 'is-enabled' : ''} ${enabled && !paused && phase === 'error' ? 'has-error' : ''}`} aria-pressed={enabled} onClick={onToggle}
      onPointerEnter={() => setReveal(value => value + 1)} onFocus={() => setReveal(value => value + 1)}>
      {enabled ? <Captions size={16} /> : <CaptionsOff size={16} />}
    </IconButton>
    <IconButton ref={sendTrigger} label={`发弹幕 ${roomId}`} hint="发弹幕" className="danmaku-send-trigger" aria-expanded={sendOpen} onClick={openSend}><MessageSquarePlus size={16} /></IconButton>
    {style === 'overlay' && sendOpen && surface && createPortal(<div ref={sendPanel} className="danmaku-send-popover" role="region" aria-label={`给 ${roomName} 发弹幕`}>
      <DanmakuComposer roomId={roomId} roomName={roomName} focusRequest={sendFocus} onEscape={() => closeSend(true)} />
    </div>, surface)}
    {style === 'overlay' && enabled && !paused && surface && createPortal(<div className="danmaku-layer" aria-hidden="true">{flights.map(item => <span key={item.id} className="danmaku-flight" style={{ top: 42 + item.lane * 25, width: item.width, color: item.color, animationDuration: `${item.duration}ms`, '--danmaku-travel': `${-item.travel}px` } as CSSProperties}>{renderDanmakuBody(item)}</span>)}</div>, surface)}
    {style === 'comments' && (enabled || sendOpen) && surface?.parentElement && createPortal(<CommentPanel roomId={roomId} messages={messages} preferences={resolveCommentPreferences(commentPreferences)} reveal={reveal} paused={paused} phase={phase} mode={displayMode} error={error} onPreferences={patch => onCommentPreferences?.(patch)}
      receiving={enabled} sending={sending} onVisibilityChange={visible => { if (!visible) closeSend() }} composer={<DanmakuComposer roomId={roomId} roomName={roomName} focusRequest={sendFocus} onEscape={() => { closeSend(); sendTrigger.current?.focus({ preventScroll: true }) }} />}
      hasEarlier={hasEarlier} loadingEarlier={loadingEarlier} historyError={historyError} onLoadEarlier={() => earlierRequest.current?.()} />, surface.parentElement)}
  </>
}
