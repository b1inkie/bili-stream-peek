import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { LoaderCircle, Users, X } from 'lucide-react'
import { AUDIENCE_LIMIT, formatAudienceScore, type AudienceMember, type AudienceSnapshot } from '../../shared/audience'
import { roomMenuPosition } from '../../shared/menu-position'
import { recordButtonInput, restorePanelFocus } from './panel-focus'
import { Hint, IconButton } from './ui'

export function AudienceDetails({ member, anchorUid }: { member: AudienceMember; anchorUid: string }) {
  const medal = member.medal
  const details: [string, string][] = [
    ['UID', member.uid ?? '未返回'], ['本次排名', `#${member.rank} · 贡献排序`],
    ['荣耀等级', member.wealthLevel === null ? '未返回' : `${member.wealthLevel} 级`],
    ['贡献值', formatAudienceScore(member.score)],
    ['粉丝牌', medal ? `${medal.name}${medal.level === null ? '' : ` · ${medal.level} 级`}` : '未返回']
  ]
  if (medal) {
    details.push(['牌子归属', medal.targetUid === null ? '未返回' : medal.targetUid === anchorUid ? '本房间主播' : `其他主播 · UID ${medal.targetUid}`])
    if (medal.lit !== null) details.push(['粉丝牌状态', medal.lit ? '已点亮' : '未点亮'])
    if (medal.intimacy !== null) details.push(['亲密度', formatAudienceScore(medal.intimacy)])
  }
  details.push(['大航海展示', ({ 1: '总督', 2: '提督', 3: '舰长' } as Record<number, string>)[member.guardLevel ?? 0] ?? '未展示'])
  if (member.guardExpiry) details.push(['大航海到期时间', member.guardExpiry])
  if (member.officialTitle) details.push(['认证信息', member.officialTitle])
  if (member.hasHeadFrame) details.push(['头像框', '接口有返回'])
  if (member.mystery) details.push(['身份展示', '平台标记为神秘用户'])
  return <div className="audience-details"><strong>{member.nickname}</strong><dl>{details.map(([name, value]) => <div key={name}><dt>{name}</dt><dd>{value}</dd></div>)}</dl><p>仅展示平台快照，未返回不等于没有，不代表完整实时在线名单。</p></div>
}

export function AudienceRow({ member, anchorUid }: { member: AudienceMember; anchorUid: string }) {
  return <Hint label={<AudienceDetails member={member} anchorUid={anchorUid} />} side="right" delayDuration={200} showOnFocus className="audience-detail-tooltip">
    <li className="audience-row" tabIndex={0} data-rank={member.rank}>
      <span className="audience-rank" aria-label={`排名 ${member.rank}`}>{member.rank}</span>
      <span className="audience-level audience-wealth" aria-label={`荣耀等级 ${member.wealthLevel ?? '未返回'}`}>{member.wealthLevel ?? '—'}</span>
      <span className={`audience-level audience-medal ${member.medal ? '' : 'is-empty'}`} aria-label={`粉丝牌等级 ${member.medal?.level ?? '未返回'}`}>{member.medal?.level ?? '—'}</span>
      <span className="audience-nickname">{member.nickname}</span>
      <span className={`audience-score ${member.score === '0' ? 'is-zero' : ''}`} aria-label={`贡献值 ${member.score ?? '未返回'}`}>{formatAudienceScore(member.score)}</span>
    </li>
  </Hint>
}

/** 显式打开、可聚焦滚动、焦点离开收起；名单只是匿名快照，不接入播放/账号/弹幕。 */
export function AudienceControl({ roomId, roomName }: { roomId: string; roomName: string }) {
  const [open, setOpen] = useState(false)
  const [snapshot, setSnapshot] = useState<AudienceSnapshot | null>(null)
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(false)
  const [position, setPosition] = useState({ x: 0, y: 0 })
  const button = useRef<HTMLButtonElement>(null), panel = useRef<HTMLElement>(null)
  const opening = useRef(false), request = useRef(0), pendingBlur = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  const openingFocus = useRef<number | undefined>(undefined)
  const cancelOpeningFocus = () => { if (openingFocus.current !== undefined) cancelAnimationFrame(openingFocus.current); openingFocus.current = undefined }
  const panelId = useId(), headingId = `${panelId}-heading`
  const clearBlur = () => { clearTimeout(pendingBlur.current); pendingBlur.current = undefined }
  const close = (restore = false) => {
    clearBlur(); cancelOpeningFocus(); opening.current = false; request.current++; setOpen(false); setLoading(false); setSnapshot(null); setError('')
    if (restore) restorePanelFocus(button.current, button.current?.dataset.panelInput === 'keyboard' ? 'keyboard' : 'pointer')
  }
  const contains = (target: Node | null) => !!target && !!panel.current?.contains(target)
  const show = () => {
    if (opening.current) { close(); return }
    clearBlur(); opening.current = true
    setSnapshot(null); setError(''); setLoading(true); setOpen(true)
    const revision = ++request.current
    if (typeof window.peek.audience?.list !== 'function') { setLoading(false); setError('观众接口尚未更新，请通过 Portkeeper 重启此实例'); return }
    void window.peek.audience.list(roomId).then(result => {
      if (request.current !== revision || !opening.current) return
      if (result.ok) setSnapshot(result.data)
      else setError(result.error)
    }).catch(() => { if (request.current === revision && opening.current) setError('观众列表加载失败，请重新打开重试') }).finally(() => {
      if (request.current === revision && opening.current) setLoading(false)
    })
  }
  const blur = (target: EventTarget | null) => {
    clearBlur()
    if (target instanceof Node && contains(target)) return
    if (target) { close(); return }
    // 点击滚动条/滚动区域有时relatedTarget为null，下一任务核验真实焦点后再决定。
    pendingBlur.current = setTimeout(() => { if (!contains(document.activeElement)) close() }, 0)
  }
  useLayoutEffect(() => {
    if (!open || !button.current || !panel.current) return
    const rect = panel.current.getBoundingClientRect(), trigger = button.current.getBoundingClientRect()
    const below = trigger.bottom + 6
    setPosition(roomMenuPosition(trigger.left, below + rect.height <= window.innerHeight - 8 ? below : trigger.top - rect.height - 6, { width: window.innerWidth, height: window.innerHeight }, rect.width, rect.height))
    // 等入口click和portal定位提交完再交接焦点，防止按钮的后续默认行为覆盖聚焦。
    openingFocus.current = requestAnimationFrame(() => {
      openingFocus.current = undefined
      if (!opening.current || !panel.current || contains(document.activeElement)) return
      const target = panel.current.querySelector<HTMLElement>('.audience-scroll') ?? panel.current
      target.focus({ preventScroll: true })
    })
    return cancelOpeningFocus
  }, [open])
  useEffect(() => {
    if (!open) return
    const outside = (event: PointerEvent) => {
      if (event.target instanceof Node && !contains(event.target) && !button.current?.contains(event.target)) close()
    }
    const leaveWindow = () => close()
    const scroll = (event: Event) => { if (event.target instanceof Node && !contains(event.target)) close() }
    const focusChanged = (event: FocusEvent) => {
      if (!opening.current || !(event.target instanceof Node)) return
      if (contains(event.target)) { clearBlur(); return }
      // 打开动画帧前允许入口保留焦点；一旦交给列表，任何外部焦点均自动收起。
      if (openingFocus.current !== undefined && event.target === button.current) return
      close()
    }
    document.addEventListener('pointerdown', outside, true)
    document.addEventListener('scroll', scroll, true)
    document.addEventListener('focusin', focusChanged, true)
    window.addEventListener('blur', leaveWindow); window.addEventListener('resize', leaveWindow)
    return () => {
      document.removeEventListener('pointerdown', outside, true); document.removeEventListener('scroll', scroll, true)
      document.removeEventListener('focusin', focusChanged, true)
      window.removeEventListener('blur', leaveWindow); window.removeEventListener('resize', leaveWindow)
    }
  }, [open])
  useEffect(() => () => { opening.current = false; request.current++; clearBlur(); cancelOpeningFocus() }, [roomId])
  return <>
    <IconButton ref={button} label={`观众列表 ${roomId}`} hint="观众列表" className="audience-trigger" aria-expanded={open} aria-haspopup="dialog" aria-controls={open ? panelId : undefined}
      onPointerDown={event => { recordButtonInput(button.current, 'pointer'); if (opening.current) event.preventDefault() }}
      onClick={event => { recordButtonInput(button.current, event.detail === 0 ? 'keyboard' : 'pointer'); show() }}><Users size={16} /></IconButton>
    {open && createPortal(<section ref={panel} id={panelId} className="audience-panel" role="dialog" aria-modal="false" aria-labelledby={headingId} tabIndex={-1} data-shortcut-native
      style={{ left: position.x, top: position.y }} onBlurCapture={event => blur(event.relatedTarget)} onFocusCapture={clearBlur}
      onPointerDown={event => {
        event.stopPropagation()
        if (!(event.target as Element).closest('.audience-row,button,.audience-scroll')) {
          event.preventDefault(); panel.current?.querySelector<HTMLElement>('.audience-scroll')?.focus({ preventScroll: true })
        }
      }} onMouseDown={event => event.stopPropagation()}
      onKeyDown={event => {
        recordButtonInput(button.current, 'keyboard')
        event.stopPropagation()
        if (event.key === 'Escape' && !event.defaultPrevented) { event.preventDefault(); close(true) }
      }}>
      <header className="audience-heading"><strong id={headingId}>观众 <span className="audience-total">{snapshot ? snapshot.total === null ? '总人数暂不可用' : `总人数 ${snapshot.total.toLocaleString('zh-CN')}` : loading ? '读取中…' : '总人数暂不可用'}</span></strong>
        <IconButton label="关闭观众列表" hint="关闭" onClick={() => close(true)}><X size={14} /></IconButton></header>
      <div className="audience-caption"><span>贡献排序</span><span>{snapshot ? `显示 ${Math.min(snapshot.members.length, AUDIENCE_LIMIT)} / 最多 ${AUDIENCE_LIMIT} 条` : `最多 ${AUDIENCE_LIMIT} 条`}</span></div>
      <div className="audience-scroll" role="region" aria-label={`${roomName} 的观众列表`} tabIndex={0} onPointerDown={event => {
        // 点击非条目空白也将焦点留在可滚动列表，而不是落回body。
        if (!(event.target as Element).closest('.audience-row')) event.currentTarget.focus({ preventScroll: true })
      }}>
        {loading ? <p className="audience-empty" role="status"><LoaderCircle size={16} className="spin" />正在读取观众…</p>
          : error ? <p className="audience-empty has-error" role="alert">{error}</p>
            : snapshot?.members.length ? <ol className="audience-list">{snapshot.members.slice(0, AUDIENCE_LIMIT).map((member, index) => <AudienceRow key={`${member.uid ?? 'anonymous'}-${index}`} member={member} anchorUid={snapshot.anchorUid} />)}</ol>
              : <p className="audience-empty">平台暂未返回可展示的观众</p>}
      </div>
      <p className="audience-note">平台名单快照，最多显示100条，不保证完整实时在线。</p>
    </section>, document.body)}
  </>
}
