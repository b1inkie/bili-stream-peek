import { useEffect, useRef, useState } from 'react'
import { Check, LoaderCircle, Plus, RefreshCw, ShieldCheck, Trash2, UserRound, X } from 'lucide-react'
import type { AccountList, AccountState, LoginProgress, LoginTicket } from '../../shared/accounts'
import { Button, Hint, IconButton, ToggleSwitch } from './ui'

export const accountStateLabel: Record<AccountState, string> = { saved: '已保存', valid: '登录有效', expired: '登录失效', unknown: '待验证' }
export function AccountsPanel() {
  const [list, setList] = useState<AccountList | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [busy, setBusy] = useState('')
  const [ticket, setTicket] = useState<LoginTicket | null>(null)
  const [phase, setPhase] = useState<LoginProgress['state'] | 'generating'>('waiting')
  const [removeId, setRemoveId] = useState<string | null>(null)
  const generation = useRef(0)
  const currentTicket = useRef<string | null>(null)
  const mounted = useRef(true)
  const pollTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  const available = typeof window.peek.accounts?.list === 'function'
  const stopLogin = () => {
    generation.current++
    clearTimeout(pollTimer.current)
    const id = currentTicket.current
    currentTicket.current = null
    if (id) void window.peek.accounts.cancelLogin(id).catch(() => {})
    setTicket(null)
    setBusy('')
  }
  const reload = async () => {
    if (!available) { setError('桌面账号接口尚未更新，请通过 Portkeeper 重启此实例'); setLoading(false); return }
    try {
      const result = await window.peek.accounts.list()
      if (!mounted.current) return
      if (result.ok) setList(result.data)
      else setError(result.error)
    } catch { if (mounted.current) setError('账号列表读取失败，请重试') }
    finally { if (mounted.current) setLoading(false) }
  }
  useEffect(() => {
    mounted.current = true
    void reload()
    return () => {
      mounted.current = false; generation.current++; clearTimeout(pollTimer.current)
      const id = currentTicket.current; currentTicket.current = null
      if (id) void window.peek.accounts.cancelLogin(id).catch(() => {})
    }
  }, [])
  const start = async () => {
    if (!available || busy) return
    stopLogin(); setError(''); setNotice(''); setBusy('login'); setPhase('generating')
    const run = ++generation.current
    try {
      const result = await window.peek.accounts.startLogin()
      if (!mounted.current || generation.current !== run) {
        if (result.ok) void window.peek.accounts.cancelLogin(result.data.id).catch(() => {})
        return
      }
      if (!result.ok) { setError(result.error); return }
      const next = result.data
      currentTicket.current = next.id; setTicket(next); setPhase('waiting')
      const poll = async () => {
        if (!mounted.current || generation.current !== run || currentTicket.current !== next.id) return
        if (Date.now() > next.expiresAt) { setPhase('expired'); return }
        try {
          const status = await window.peek.accounts.pollLogin(next.id)
          if (!mounted.current || generation.current !== run) return
          if (!status.ok) {
            setError(status.error)
            // 不自动刷接口；用户可显式重试同一二维码，成功票据不被丢弃。
            return
          }
          setPhase(status.data.state)
          if (status.data.state === 'success') {
            setNotice(`已保存 ${status.data.account.name}，下次打开无需再次扫码`)
            stopLogin(); await reload(); return
          }
          if (status.data.state === 'expired' || status.data.state === 'cancelled') return
          pollTimer.current = setTimeout(() => { void poll() }, 1500)
        } catch { if (mounted.current && generation.current === run) setError('登录状态查询失败，请重试') }
      }
      pollTimer.current = setTimeout(() => { void poll() }, 1200)
    } catch { if (mounted.current && generation.current === run) setError('二维码申请失败，请重试') }
    finally { if (mounted.current && generation.current === run) setBusy('') }
  }
  const retryPoll = async () => {
    if (!ticket || busy) return
    setBusy('poll'); setError('')
    const run = generation.current
    try {
      const result = await window.peek.accounts.pollLogin(ticket.id)
      if (!mounted.current || generation.current !== run) return
      if (!result.ok) { setError(result.error); return }
      setPhase(result.data.state)
      if (result.data.state === 'success') {
        setNotice(`已保存 ${result.data.account.name}，下次打开无需再次扫码`)
        stopLogin(); await reload()
      } else if (result.data.state === 'waiting' || result.data.state === 'scanned') setNotice('尚未确认登录，请在手机上确认后点击重试')
    } catch { if (mounted.current && generation.current === run) setError('登录状态查询失败，请重试') }
    finally { if (mounted.current && generation.current === run) setBusy('') }
  }
  const action = async (id: string, kind: 'select' | 'remove' | 'validate') => {
    if (busy) return
    setBusy(id); setError(''); setNotice('')
    try {
      const result = await window.peek.accounts[kind](id)
      if (!mounted.current) return
      if (result.ok) { setList(result.data); setRemoveId(null); if (kind === 'select') setNotice('已设置默认账号，不影响匿名预览') }
      else setError(result.error)
    } catch { if (mounted.current) setError('账号操作失败，请重试') }
    finally { if (mounted.current) setBusy('') }
  }

  const changeAutoEntry = async (value: boolean) => {
    if (busy || !list) return
    setBusy('auto-entry'); setError(''); setNotice('')
    try {
      if (typeof window.peek.accounts.setAutoEnterDefault !== 'function') { setError('桌面账号接口尚未更新，请通过 Portkeeper 重启此实例'); return }
      const result = await window.peek.accounts.setAutoEnterDefault(value)
      if (!mounted.current) return
      if (result.ok) setList(result.data)
      else setError(result.error)
    } catch { if (mounted.current) setError('进房设置保存失败，请重试') }
    finally { if (mounted.current) setBusy('') }
  }
  return <div className="accounts-panel">
    <div className="accounts-toolbar"><span>{list ? `${list.accounts.length} 个账号` : '本机账号'}</span><Button variant="primary" disabled={!list?.secureStorage || !!busy} onClick={() => { void start() }}><Plus size={15} />添加账号</Button></div>
    {loading && <div className="accounts-loading"><LoaderCircle size={18} className="spin" />读取账号…</div>}
    {!loading && !list && <Button disabled={!!busy} onClick={() => { setError(''); setLoading(true); void reload() }}>重新读取</Button>}
    {list && !list.secureStorage && <div className="account-error" role="alert">系统安全存储不可用，已禁用新增登录，不会将凭据写成明文。</div>}
    {error && <div className="account-error" role="alert">{error}{ticket && phase !== 'expired' && <button className="account-inline-action" disabled={!!busy} onClick={() => { void retryPoll() }}>重试查询</button>}</div>}
    {notice && <div className="account-notice" role="status">{notice}</div>}
    {(ticket || phase === 'generating' && busy === 'login') && <section className="account-login" aria-label="扫码登录">
      <div className="account-login-heading"><strong>使用哔哩哔哩 App 扫码</strong><IconButton label="取消扫码登录" hint="取消" hintDelayDuration={50} onClick={() => { stopLogin(); setBusy(''); setPhase('cancelled') }}><X size={16} /></IconButton></div>
      <div className="account-qr">
        {ticket && <img src={ticket.image} width={208} height={208} alt="哔哩哔哩登录二维码" draggable={false} />}
        {phase === 'generating' && <LoaderCircle size={24} className="spin" />}
        {(phase === 'expired' || phase === 'cancelled') && <div className="account-qr-cover"><span>二维码已失效</span><Button onClick={() => { void start() }}>重新生成</Button></div>}
      </div>
      <p className="account-scan-state" role="status">{phase === 'generating' ? '正在生成二维码…' : phase === 'scanned' ? '已扫码，请在手机上确认登录' : phase === 'expired' ? '二维码已过期，请重新生成' : '请扫码并在手机上确认，本机不会接触账号密码'}</p>
    </section>}
    {list && !loading && !list.accounts.length && !ticket && <div className="accounts-empty"><UserRound size={27} /><strong>还没有保存的账号</strong><p>扫码后本机加密保存，支持添加多个账号。</p></div>}
    <div className="account-list">{list?.accounts.map(account => <div key={account.id} className={`account-row ${list.activeId === account.id ? 'is-default' : ''}`}>
      <div className="account-avatar" aria-hidden="true">{account.name.slice(0, 1)}</div>
      <div className="account-profile"><strong>{account.name}{list.activeId === account.id && <span className="account-default">默认</span>}</strong><span>UID {account.uid}</span><small className={`account-session-state ${account.state}`}>{accountStateLabel[account.state]}</small></div>
      <div className="account-actions">
        <IconButton label={`将${account.name}设为默认账号`} hint="设为默认账号，不影响预览" hintDelayDuration={50} disabled={!!busy || list.activeId === account.id} onClick={() => { void action(account.id, 'select') }}><Check size={16} /></IconButton>
        <IconButton label={`验证${account.name}登录状态`} hint="验证登录状态" hintDelayDuration={50} disabled={!!busy} onClick={() => { void action(account.id, 'validate') }}><RefreshCw size={15} className={busy === account.id ? 'spin' : ''} /></IconButton>
        <IconButton label={`移除${account.name}`} hint="移除本机登录" hintDelayDuration={50} disabled={!!busy} onClick={() => setRemoveId(account.id)}><Trash2 size={15} /></IconButton>
      </div>
      {removeId === account.id && <div className="account-remove-confirm"><span>从本机移除这个账号？</span><Button disabled={!!busy} onClick={() => setRemoveId(null)}>取消</Button><Button variant="danger" disabled={!!busy} onClick={() => { void action(account.id, 'remove') }}>移除</Button></div>}
    </div>)}</div>
    {list && <div className="account-entry-preference"><div><strong>进入时自动使用默认账号</strong><p>关闭时，多个可用账号需选择；只有一个时直接使用。开启后仅在点击进房时使用默认账号，不会自动进房。</p></div><ToggleSwitch label="进入直播间时不询问，自动使用默认账号" checked={list.autoEnterDefault ?? false} disabled={!!busy} onCheckedChange={value => { void changeAutoEntry(value) }} /></div>}
    <div className="account-storage-note"><ShieldCheck size={15} /><span>登录加密保存在本机。Peek 视频取流仍匿名；只有点击卡片进房按钮才建立账号在线会话。平台会话失效时需重新扫码。</span></div>
  </div>
}
