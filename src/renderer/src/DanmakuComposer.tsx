import { useEffect, useRef } from 'react'
import { LoaderCircle, Send } from 'lucide-react'
import { Hint } from './ui'
import { useRoomEntries } from './room-entry-state'
import { useDanmakuDrafts, emptyDanmakuDraft, setDanmakuDraft, sendDanmakuDraft } from './danmaku-drafts'
import { requestRoomEntry } from './room-entry-request'
import { DANMAKU_SEND_MAX_LIMIT, danmakuTextProblem, resolveDanmakuSendLimit } from '../../shared/danmaku-send'

export function DanmakuComposer({ roomId, roomName, focusRequest = 0, onEscape, onActivity }: {
  roomId: string; roomName: string; focusRequest?: number; onEscape?: () => void; onActivity?: (active: boolean) => void
}) {
  const session = useRoomEntries(state => state.entries[roomId])
  const draft = useDanmakuDrafts(state => state.drafts[roomId] ?? emptyDanmakuDraft)
  const root = useRef<HTMLDivElement>(null)
  const input = useRef<HTMLInputElement>(null)
  const composing = useRef(false)
  const lastFocusRequest = useRef(0)
  const entered = session?.phase === 'entered', canSend = entered && !!session.sessionId
  const activity = useRef(onActivity); activity.current = onActivity
  useEffect(() => {
    if (!focusRequest) return
    const explicit = lastFocusRequest.current !== focusRequest
    const frame = requestAnimationFrame(() => {
      if (document.querySelector('[role="dialog"]')) return
      if (!explicit && !root.current?.contains(document.activeElement)) return
      lastFocusRequest.current = focusRequest
      input.current?.focus({ preventScroll: true })
    })
    return () => cancelAnimationFrame(frame)
  }, [focusRequest, canSend])
  useEffect(() => () => activity.current?.(false), [])
  const count = Array.from(draft.text.trim()).length
  const limit = resolveDanmakuSendLimit(session?.danmakuLimit)
  const problem = danmakuTextProblem(draft.text, limit.maxLength)
  const entering = session?.phase === 'entering'
  const buttonDisabled = draft.sending || entering || (entered && (!canSend || !!problem))
  const actionLabel = draft.sending ? '发送中' : !session ? '选择账号并进入直播间' : '发送弹幕'
  const hint = <>
    <strong className="tooltip-title">发送到：{roomName}</strong>
    <span className="tooltip-description">{entered ? `当前账号：${session.accountName}` : entering ? '正在进入直播间…' : '尚未进入：点击右侧发送图标选择账号并进入，不会自动发送草稿。'}</span>
    <span className="tooltip-description">{limit.source === 'platform' ? `当前账号在该房间的字数限制：${limit.maxLength}字` : entered ? `字数限制获取失败，暂按${limit.maxLength}字限制` : `进房后读取账号字数限制，当前暂按${limit.maxLength}字显示`}</span>
    {entered && !session.sessionId && <span className="tooltip-description" role="alert">当前会话尚不支持发送，请退出后重新进入</span>}
    {draft.error ? <span className="tooltip-description danmaku-send-error" role="alert">{draft.error}</span> : draft.notice ? <span className="tooltip-description danmaku-send-notice" role="status">{draft.notice}</span> : draft.sending ? <span className="tooltip-description" role="status">正在发送，请勿重复提交</span> : count > limit.maxLength ? <span className="tooltip-description danmaku-send-error">{problem}</span> : null}
  </>
  return <div ref={root} className="danmaku-composer" data-shortcut-native onPointerDown={event => event.stopPropagation()}
    onFocusCapture={event => { if (event.target === input.current) activity.current?.(true) }}
    onBlurCapture={event => { if (!(event.relatedTarget instanceof Node) || !event.currentTarget.contains(event.relatedTarget)) activity.current?.(false) }}
    onKeyDown={event => {
      event.stopPropagation()
      if (event.key === 'Escape' && !event.nativeEvent.isComposing && !composing.current && event.nativeEvent.keyCode !== 229) { event.preventDefault(); onEscape?.() }
    }}>
    <div className="danmaku-send-row">
      <div className={`danmaku-send-field ${count > limit.maxLength || draft.error ? 'has-error' : ''}`}>
        <Hint label={hint} className="danmaku-composer-hint" side="bottom" hoverOnly delayDuration={150}>
          <input ref={input} type="text" aria-label={`发送到 ${roomName} 的弹幕`} placeholder={entered ? '说点什么……' : entering ? '正在进入…' : '进入直播间后可发送'} value={draft.text} maxLength={DANMAKU_SEND_MAX_LIMIT * 2} readOnly={!canSend}
            aria-invalid={count > limit.maxLength || !!draft.error} style={{ paddingRight: `${Math.max(42, String(count).length * 7 + String(limit.maxLength).length * 7 + 16)}px` }}
            onChange={event => setDanmakuDraft(roomId, event.target.value)}
            onCompositionStart={() => { composing.current = true }} onCompositionEnd={() => { composing.current = false }}
            onKeyDown={event => {
              if (event.key !== 'Enter' || event.nativeEvent.isComposing || composing.current || event.nativeEvent.keyCode === 229) return
              event.preventDefault(); event.stopPropagation()
              if (!event.repeat && canSend) void sendDanmakuDraft(roomId)
            }} />
        </Hint>
        <span className={`danmaku-send-count ${count > limit.maxLength ? 'is-invalid' : ''}`} aria-hidden="true">{count}/{limit.maxLength}</span>
      </div>
      <Hint label={actionLabel}>
        <button type="button" className="icon-button danmaku-submit" aria-label={actionLabel} aria-busy={draft.sending} disabled={buttonDisabled}
          onClick={() => { if (!session) requestRoomEntry(roomId); else if (canSend) void sendDanmakuDraft(roomId) }}>
          {draft.sending ? <LoaderCircle size={15} className="is-spinning" /> : <Send size={15} />}
        </button>
      </Hint>
    </div>
  </div>
}
