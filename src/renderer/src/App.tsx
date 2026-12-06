import { useEffect, useRef, useState } from 'react'
import { Grid2X2, Headphones, Info, Keyboard, Minus, MonitorPlay, Pause, Play, Plus, Radio, RefreshCw, Scan, Settings, ShieldCheck, VolumeX, X } from 'lucide-react'
import { version } from '../../../package.json'
import { MAX_ROOMS, pauseStateSchema, type QualityPreference } from '../../shared/contracts'
import { parseRoomInput, type RoomInput } from '../../shared/room-input'
import { LiveTile } from './LiveTile'
import { useBoard } from './store'
import { ActivityPanelButton, Button, Hint, HintProvider, IconButton, Modal, ThemedSelect, ToggleSwitch } from './ui'
import { SidebarRoomList } from './SidebarRoomList'
import { restorePauseState } from '../../shared/playback-state'
import { qualityPreferenceOptions } from '../../shared/quality'
import { queryRoomStatuses, refreshOfflineRooms } from './room-status'
import { reconcileCanvasOrder } from '../../shared/room-order'
import { isShortcutEditingTarget, resolveShortcutSettings, shortcutAction } from '../../shared/shortcuts'
import { ShortcutSettings } from './ShortcutSettings'

export function App() {
  const rooms = useBoard(state => state.rooms)
  const paused = useBoard(state => state.paused)
  const liveStatuses = useBoard(state => state.liveStatuses)
  const checkingStatus = useBoard(state => state.checkingStatus)
  const [refreshingRooms, setRefreshingRooms] = useState(false)
  const refreshInProgress = useRef(false)
  const controlsOnFocus = useBoard(state => state.controlsOnFocus)
  const shortcuts = useBoard(state => state.shortcuts)
  const board = useRef<HTMLDivElement>(null)
  const [addOpen, setAddOpen] = useState(false)
  const [settingsOpen, setSettingsOpen] = useState(false)
  const [shortcutsOpen, setShortcutsOpen] = useState(false)
  const [aboutOpen, setAboutOpen] = useState(false)
  const [sidebarOpen, setSidebarOpen] = useState(true)
  const [input, setInput] = useState('')
  const [inputError, setInputError] = useState('')
  const [inputKind, setInputKind] = useState<RoomInput['kind']>('room')
  const [adding, setAdding] = useState(false)
  const addRequest = useRef(0)
  const changeAddOpen = (open: boolean) => { addRequest.current++; setAdding(false); setAddOpen(open) }
  useEffect(() => () => { addRequest.current++ }, [])
  const [defaultQuality, setDefaultQuality] = useState<QualityPreference>('preview')
  const [selected, setSelected] = useState('')
  const [order, setOrder] = useState<string[]>([])
  const canvasOrder = useRef<string[]>([])
  const [toast, setToast] = useState('')
  const [storageError, setStorageError] = useState('')
  const [canSave, setCanSave] = useState(false)
  const [viewportWidth, setViewportWidth] = useState(1200)
  const allPaused = rooms.length > 0 && rooms.every(room => paused[room.id])
  const activeCount = rooms.filter(room => !paused[room.id]).length
  const offlineCount = rooms.filter(room => liveStatuses[room.id]?.state === 'offline').length
  const refreshRooms = async () => {
    if (refreshInProgress.current) return
    if (typeof window.peek.checkRoomStatus !== 'function') { setToast('桌面接口尚未更新，请通过 Portkeeper 重启此实例'); return }
    refreshInProgress.current = true
    setRefreshingRooms(true)
    try {
      const result = await refreshOfflineRooms()
      setToast(result.failed ? `已检查 ${result.checked} 个房间，${result.started} 个已开播；${result.failed} 个查询失败，状态保留` : result.started ? `${result.started} 个房间已开播，未自动播放` : result.checked ? '已检查，暂无新开播' : '没有待刷新的未开播房间')
    } finally { refreshInProgress.current = false; setRefreshingRooms(false) }
  }

  useEffect(() => {
    const snapshot = () => {
      const state = useBoard.getState()
      if (!state.loaded) return
      try { sessionStorage.setItem('peek:pause-intent', JSON.stringify(restorePauseState(state.rooms, state.paused))) } catch { /* 磁盘保存仍由 workspace 接口承担。 */ }
    }
    snapshot()
    const unsubscribe = useBoard.subscribe(snapshot)
    return () => { snapshot(); unsubscribe() }
  }, [])
  useEffect(() => {
    // React 热更新会重跑 effect；已加载时保留当前房间与暂停状态，不用磁盘旧快照覆盖。
    if (useBoard.getState().loaded) { setCanSave(true); return }
    let disposed = false
    void window.peek.loadWorkspace().then(result => {
      if (disposed) return
      if (result.ok) {
        let current: Record<string, boolean> | undefined
        try { current = pauseStateSchema.parse(JSON.parse(sessionStorage.getItem('peek:pause-intent') || 'null')) } catch { /* 首次启动只使用持久布局。 */ }
        const restoredPaused = restorePauseState(result.data.rooms, result.data.paused, current)
        useBoard.setState({ rooms: result.data.rooms, paused: restoredPaused, controlsOnFocus: result.data.controlsOnFocus ?? true, shortcuts: resolveShortcutSettings(result.data.shortcuts), loaded: true }); setCanSave(true)
      }
      else { setStorageError(result.error); useBoard.setState({ loaded: true }) }
    })
    return () => { disposed = true }
  }, [])
  useEffect(() => {
    if (!canSave || !useBoard.getState().loaded) return
    void window.peek.saveWorkspace({ version: 1, rooms, paused, controlsOnFocus, shortcuts }).then(result => { if (!result.ok) setStorageError(result.error); else setStorageError('') })
  }, [rooms, paused, controlsOnFocus, shortcuts, canSave])
  useEffect(() => {
    const state = useBoard.getState()
    if (!state.loaded || typeof window.peek.checkRoomStatus !== 'function') return
    // 恢复暂停房间时只查询一次开播状态，不取流；已知状态交由手动刷新。
    const unknownPaused = rooms.filter(room => paused[room.id] && !state.liveStatuses[room.id]).map(room => room.id)
    if (unknownPaused.length) void queryRoomStatuses(unknownPaused)
  }, [rooms, paused])
  useEffect(() => {
    if (!toast) return
    const timer = setTimeout(() => setToast(''), 3800)
    return () => clearTimeout(timer)
  }, [toast])
  useEffect(() => {
    const element = board.current!
    const observer = new ResizeObserver(([entry]) => setViewportWidth(entry.contentRect.width))
    observer.observe(element)
    return () => observer.disconnect()
  }, [])
  useEffect(() => {
    const shortcut = (event: KeyboardEvent) => {
      const action = shortcutAction(event, shortcuts, { editable: isShortcutEditingTarget(event.target), modalOpen: addOpen || settingsOpen || aboutOpen || shortcutsOpen || !!document.querySelector('[role="dialog"],[role="menu"]') })
      if (!action) return
      event.preventDefault()
      if (action === 'toggleSidebar') setSidebarOpen(open => !open)
      if (action === 'addRoom') { setInputError(''); setAddOpen(true) }
    }
    window.addEventListener('keydown', shortcut)
    return () => window.removeEventListener('keydown', shortcut)
  }, [shortcuts, addOpen, settingsOpen, aboutOpen, shortcutsOpen])
  const focusTile = (id: string) => { setSelected(id); setOrder(previous => [...previous.filter(value => value !== id), id]) }
  const add = async () => {
    if (adding) return
    let request: RoomInput
    try {
      const parsed = parseRoomInput({ value: input, kind: inputKind })
      request = { value: parsed.id, kind: parsed.kind }
    } catch (error) { setInputError(error instanceof Error ? error.message : '输入无效'); return }
    if (typeof window.peek.lookupRoom !== 'function') {
      setInputError('桌面接口尚未更新，请重启桌面服务后重试；仅刷新页面无效。')
      return
    }
    const generation = ++addRequest.current
    setAdding(true); setInputError('')
    try {
      const result = await window.peek.lookupRoom(request)
      if (generation !== addRequest.current) return
      if (!result.ok) { setInputError(result.error); return }
      const { roomId, anchor } = result.data
      useBoard.getState().add(roomId, viewportWidth, defaultQuality)
      const metadata = { ...(result.data.title ? { title: result.data.title } : {}), ...(anchor ? { anchor } : {}) }
      if (Object.keys(metadata).length) useBoard.getState().update(roomId, metadata)
      if (result.data.liveState) useBoard.getState().setLiveStatus(roomId, { state: result.data.liveState, checkedAt: Date.now() })
      focusTile(roomId); setInput(''); setInputError(''); changeAddOpen(false)
      setToast(result.data.uid ? `已找到${anchor ? ` ${anchor} 的` : ''}直播间 ${roomId}` : `已添加直播间 ${roomId}`)
    } catch (error) { if (generation === addRequest.current) setInputError((error as Error).message) }
    finally { if (generation === addRequest.current) setAdding(false) }
  }
  const worldWidth = Math.max(viewportWidth, ...rooms.map(room => room.x + room.width + 48))
  const worldHeight = Math.max(620, ...rooms.map(room => room.y + room.height + 120))
  canvasOrder.current = reconcileCanvasOrder(canvasOrder.current, rooms)
  const roomById = new Map(rooms.map(room => [room.id, room]))
  const canvasRooms = canvasOrder.current.map(id => roomById.get(id)!)

  return <HintProvider delayDuration={500} skipDelayDuration={100}>
    <div className="app-shell">
      <header className="titlebar">
        <div className="brand-mark"><MonitorPlay size={18} /></div><strong className="app-name">BILI STREAM PEEK</strong>
        <span className="titlebar-spacer" />
        <div className="titlebar-actions" role="toolbar" aria-label="画布操作">
          <IconButton label="全部静音" hintSide="bottom" disabled={!rooms.length} onClick={() => { rooms.forEach(room => useBoard.getState().update(room.id, { muted: true })); setToast('所有窗口已静音') }}><VolumeX size={16} /></IconButton>
          <IconButton label={allPaused ? '全部播放' : '全部暂停'} hintSide="bottom" disabled={!rooms.length} onClick={() => useBoard.getState().pauseAll(!allPaused)}>{allPaused ? <Play size={15} /> : <Pause size={15} />}</IconButton>
          <IconButton label="自动排列" hintSide="bottom" disabled={!rooms.length} onClick={() => { useBoard.getState().arrange(viewportWidth); setToast('已自动排列窗口') }}><Grid2X2 size={15} /></IconButton>
          <IconButton label="添加直播间" hintSide="bottom" className="titlebar-add" data-add-trigger onClick={() => { setInputError(''); setAddOpen(true) }}><Plus size={18} /></IconButton>
        </div>
        <div className="window-buttons">
          <button aria-label="最小化窗口" onClick={() => window.peek.windowAction('minimize')}><Minus size={15} /></button>
          <button aria-label="最大化窗口" onClick={() => window.peek.windowAction('maximize')}><Scan size={13} /></button>
          <button aria-label="关闭窗口" className="window-close" onClick={() => window.peek.windowAction('close')}><X size={16} /></button>
        </div>
      </header>
      <div className="workspace-layout">
        <nav className="activity-bar" aria-label="活动栏">
          <Hint label="直播间列表" side="right"><button className={`activity-button ${sidebarOpen ? 'is-active' : ''}`} aria-label="直播间列表" aria-expanded={sidebarOpen} aria-controls="room-sidebar" onClick={() => setSidebarOpen(open => !open)}><Radio size={21} />{rooms.length > 0 && <span className="activity-count" aria-hidden="true">{rooms.length}</span>}</button></Hint>
          <div className="activity-spacer" />
          <ActivityPanelButton label="快捷键" open={shortcutsOpen} data-shortcuts-trigger onClick={() => { setSettingsOpen(false); setAboutOpen(false); setShortcutsOpen(true) }}><Keyboard size={21} /></ActivityPanelButton>
          <ActivityPanelButton label="设置" open={settingsOpen} data-settings-trigger onClick={() => { setShortcutsOpen(false); setAboutOpen(false); setSettingsOpen(true) }}><Settings size={21} /></ActivityPanelButton>
          <ActivityPanelButton label="关于" open={aboutOpen} data-about-trigger onClick={() => { setShortcutsOpen(false); setSettingsOpen(false); setAboutOpen(true) }}><Info size={21} /></ActivityPanelButton>
        </nav>
        <aside id="room-sidebar" className="sidebar" aria-label="直播间" hidden={!sidebarOpen}>
          <div className="sidebar-section-title"><h2>直播间</h2><span>{rooms.length} / {MAX_ROOMS}</span></div>
          <div className="sidebar-actions" role="toolbar" aria-label="直播间操作"><IconButton label="刷新直播间" hint="刷新直播间" disabled={!offlineCount || refreshingRooms || Object.values(checkingStatus).some(Boolean)} aria-busy={refreshingRooms} onClick={() => { void refreshRooms() }}><RefreshCw size={15} className={refreshingRooms ? 'spin' : ''} /></IconButton></div>
          <SidebarRoomList selected={selected} onSelect={id => { focusTile(id); document.querySelector(`[data-room-id="${id}"]`)?.scrollIntoView({ block: 'nearest', inline: 'nearest', behavior: 'smooth' }) }} />
        </aside>
        <main className="workspace-main" aria-label="直播画布">
          {storageError && <div className="persistent-error" role="alert">{storageError}</div>}
          <div className="canvas-viewport" ref={board} data-testid="canvas-viewport">
            <div className="canvas-world" style={{ width: worldWidth, height: worldHeight }}>
              {rooms.length === 0 && <div className="empty-state"><div className="empty-grid"><div /><div /><div /><div /></div><div className="empty-symbol"><MonitorPlay size={32} strokeWidth={1.5} /></div><span className="empty-kicker">一张画布，多个直播</span><h2>把想看的直播放在一起</h2><p>添加直播间 ID，即可开始预览。<br />自由拖动和缩放，让每一路画面各就其位。</p><Button variant="primary" onClick={() => setAddOpen(true)}><Plus size={17} />添加第一个直播间</Button><span className="keyboard-hint"><kbd>Ctrl</kbd> + <kbd>K</kbd> 快速添加</span></div>}
              {canvasRooms.map((room, index) => <LiveTile key={room.id} room={room} selected={selected === room.id} zIndex={10 + Math.max(index, order.indexOf(room.id) + rooms.length)} onFocus={() => focusTile(room.id)} />)}
            </div>
          </div>
          <footer className="statusbar"><span><span className="status-dot" />{rooms.length ? `${activeCount} 路已请求播放` : '画布已就绪'}</span><span><Headphones size={12} />新增窗口默认静音</span><span className="status-spacer" /><span>拖动标题栏移动 · 拖动边缘缩放</span></footer>
        </main>
      </div>
      <Modal open={addOpen} onOpenChange={changeAddOpen} title="添加直播间" description="按直播间或用户空间添加，只解析链接，不打开网页。">
        <form onSubmit={event => { event.preventDefault(); void add() }} aria-busy={adding}>
          <div className="form-row"><label className="field-label" htmlFor="room-id">{inputKind === 'uid' ? '用户 UID / 空间链接' : '直播间 ID / 直播间链接'}</label><ThemedSelect label="输入类型" value={inputKind} onChange={value => { addRequest.current++; setAdding(false); setInputKind(value as RoomInput['kind']); setInputError('') }} options={[{ value: 'room', label: '直播间' }, { value: 'uid', label: '用户空间' }]} /></div>
          <input id="room-id" className={`text-input ${inputError ? 'invalid' : ''}`} placeholder={inputKind === 'uid' ? 'UID 或 https://space.bilibili.com/UID' : '房间号或 https://live.bilibili.com/房间号'} value={input} disabled={adding} onChange={event => { setInput(event.target.value); setInputError('') }} autoComplete="off" aria-describedby="room-id-error" />
          <div id="room-id-error" className="field-message" role={inputError ? 'alert' : undefined}>{inputError || (adding ? '正在查询直播间…' : inputKind === 'uid' ? '自动提取 UID，查询对应直播间。' : '自动提取直播间 ID，支持带参数的分享链接。')}</div>
          <div className="form-row"><label className="field-label">首次选流策略</label><ThemedSelect label="初始画质" value={defaultQuality} onChange={value => setDefaultQuality(value as QualityPreference)} options={qualityPreferenceOptions} /></div>
          <div className="info-callout"><ShieldCheck size={16} /><p>不主动建立弹幕连接或发送进房上报。<br />这不代表平台无法记录媒体请求。</p></div>
          <div className="modal-actions"><Button type="button" onClick={() => changeAddOpen(false)}>取消</Button><Button variant="primary" type="submit" disabled={adding}><Plus size={16} />{adding ? '正在查询…' : '添加并播放'}</Button></div>
        </form>
      </Modal>
      <Modal open={shortcutsOpen} onOpenChange={setShortcutsOpen} title="快捷键" restoreFocusSelector="[data-shortcuts-trigger]" onEscapeKeyDown={event => { if (event.target instanceof Element && event.target.closest('[data-shortcut-recorder][aria-pressed="true"]')) event.preventDefault() }}>
        <ShortcutSettings />
      </Modal>
      <Modal open={settingsOpen} onOpenChange={setSettingsOpen} title="设置" restoreFocusSelector="[data-settings-trigger]">
        <Hint delayDuration={50} className="settings-hint" label="用于新添加窗口的首次选流，之后只显示当前直播实际可用的档位。" side="top"><div className="form-row settings-preference"><strong>新窗口选流策略</strong><ThemedSelect label="默认画质" contentClassName="settings-select" value={defaultQuality} onChange={value => setDefaultQuality(value as QualityPreference)} options={qualityPreferenceOptions} /></div></Hint>
        <Hint delayDuration={50} className="settings-hint" label="开启后，仅正常播放的卡片在鼠标移入或键盘聚焦时显示控件；暂停、连接中、缓冲及播放失败时始终显示。关闭后所有卡片常显，控件均覆盖在画面内。" side="top"><div className="form-row settings-toggle"><strong>卡片控件在聚焦时显示</strong><ToggleSwitch label="卡片控件在聚焦时显示" checked={controlsOnFocus} onCheckedChange={value => useBoard.getState().setControlsOnFocus(value)} /></div></Hint>
      </Modal>
      <Modal open={aboutOpen} onOpenChange={setAboutOpen} title="关于" restoreFocusSelector="[data-about-trigger]">
        <div className="about-identity"><div className="about-symbol"><MonitorPlay size={29} strokeWidth={1.5} /></div><strong>BILI STREAM PEEK</strong><p>多直播画布</p></div>
        <dl className="about-details"><div><dt>版本</dt><dd>{version}</dd></div><div><dt>技术栈</dt><dd>Electron · React · TypeScript</dd></div></dl>
      </Modal>
      {toast && <div className="toast" role="status"><ShieldCheck size={16} />{toast}</div>}
    </div>
  </HintProvider>
}
