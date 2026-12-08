import { useEffect, useRef, useState } from 'react'
import { LoaderCircle, LogIn, LogOut } from 'lucide-react'
import type { AccountList } from '../../shared/accounts'
import { entryAccountChoice } from '../../shared/room-entry'
import { Button, IconButton, Modal } from './ui'
import { observeRoomEntries, refreshRoomEntries, useRoomEntries } from './room-entry-state'
import { RoomPresenceIcon } from './RoomPresenceIcon'
import { roomPresenceStatus, type RoomPresenceStatus } from '../../shared/live-status'
import type { PlaybackPhase } from '../../shared/playback-state'
import { onRoomEntryRequest } from './room-entry-request'

export function RoomEntryControl({ roomId, paused = false, playbackPhase }: { roomId: string; paused?: boolean; playbackPhase?: PlaybackPhase }) {
  const status = useRoomEntries(state => state.entries[roomId])
  const [busy, setBusy] = useState(false)
  const [list, setList] = useState<AccountList | null>(null)
  const [error, setError] = useState('')
  const [open, setOpen] = useState(false)
  const mounted = useRef(true)
  const pending = useRef(false)
  const run = useRef(0)
  const api = () => window.peek.roomEntry
  useEffect(() => {
    mounted.current = true; pending.current = false; setBusy(false)
    const unsubscribe = observeRoomEntries()
    return () => { mounted.current = false; run.current++; unsubscribe() }
  }, [])
  const enter = async (accountId: string, operation: number) => {
    const result = await api().enter(roomId, accountId)
    if (!mounted.current || operation !== run.current) return
    if (!result.ok) { setError(result.error); setOpen(true); return }
    await refreshRoomEntries()
    if (mounted.current && operation === run.current) { setOpen(false); setError('') }
  }
  const perform = async (accountId?: string) => {
    if (pending.current) return
    pending.current = true; setBusy(true); setError('')
    const operation = ++run.current
    try {
      if (typeof api()?.enter !== 'function') { setError('桌面进房接口尚未更新，请通过 Portkeeper 重启 ai-test'); setOpen(true); return }
      if (status) {
        const result = await api().leave(roomId)
        if (!mounted.current || operation !== run.current) return
        if (!result.ok) { setError(result.error); setOpen(true); return }
        await refreshRoomEntries()
        return
      }
      if (accountId) { await enter(accountId, operation); return }
      const result = await window.peek.accounts.list()
      if (!mounted.current || operation !== run.current) return
      if (!result.ok) { setError(result.error); setOpen(true); return }
      setList(result.data)
      const choice = entryAccountChoice(result.data)
      if (choice.kind === 'auto') await enter(choice.accountId, operation)
      else { setOpen(true); if (choice.kind === 'none') setError('请先在活动栏“账号”中登录有效账号，再进入直播间。') }
    } catch {
      if (mounted.current && operation === run.current) { setError('进房操作失败，请检查网络后重试'); setOpen(true) }
    } finally {
      if (operation === run.current) {
        pending.current = false
        if (mounted.current) setBusy(false)
      }
    }
  }
  const close = (value: boolean) => {
    if (value) { setOpen(true); return }
    setOpen(false)
    if (pending.current) {
      const cancellation = ++run.current
      void api()?.leave(roomId).then(() => refreshRoomEntries()).catch(() => {}).finally(() => {
        if (cancellation === run.current) { pending.current = false; if (mounted.current) setBusy(false) }
      })
    }
  }
  useEffect(() => onRoomEntryRequest(roomId, () => { if (!status) void perform() }), [roomId, status])
  const entered = status?.phase === 'entered'
  const presence: RoomPresenceStatus = roomPresenceStatus(playbackPhase, paused)
  const label = status ? '退出该直播间' : '进入该直播间'
  return <>
    <IconButton label={`${label} ${roomId}`} hint={status ? <><span>{label}</span><span>当前账号：{status.accountName || '连接中'}；只退出进房会话，不停止视频。</span></> : '进入该直播间'} hintDelayDuration={50}
      className={`room-entry-trigger ${entered ? `is-entered ${presence}` : ''}`} aria-pressed={!!status} disabled={busy && !status} onClick={() => { if (busy && status) close(false); else void perform() }}>
      {busy || status?.phase === 'entering' ? <LoaderCircle size={15} className="spin" /> : entered ? <RoomPresenceIcon status={presence} size={16} /> : <LogIn size={15} />}
    </IconButton>
    <Modal open={open} onOpenChange={close} title={status ? '直播间会话' : '选择进房账号'} description="进房会向平台上报所选账号并建立在线连接；退出断开连接，不退出账号登录，也不改变视频或声音。" restoreFocusSelector={`[data-room-id="${roomId}"] .room-entry-trigger`}>
      {error && <div className="account-error" role="alert">{error}</div>}
      {!status && <div className="room-entry-accounts">{list?.accounts.map(account => <Button key={account.id} className="room-entry-account" disabled={busy || account.state === 'expired'} onClick={() => { void perform(account.id) }}>
        <span className="account-avatar" aria-hidden="true">{account.name.slice(0, 1)}</span><span>{account.name}{list.activeId === account.id && <small className="account-default">默认</small>}</span><span className="room-entry-account-status">{account.state === 'expired' ? '登录失效' : '以此账号进入'}</span><LogIn size={15} />
      </Button>)}</div>}
      <div className="modal-actions"><Button onClick={() => close(false)}>取消</Button>{status && <Button disabled={busy} onClick={() => { void perform() }}><LogOut size={15} />退出该直播间</Button>}</div>
    </Modal>
  </>
}
