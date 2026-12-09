import { useEffect, useRef, useState } from 'react'
import { ExternalLink, Headphones, Info, Keyboard, Minus, MonitorPlay, Pause, Play, Plus, Radio, RefreshCw, Scan, Settings, ShieldCheck, UserRound, VolumeX, X } from 'lucide-react'
import { version } from '../../../package.json'
import { MAX_ROOMS, type QualityPreference } from '../../shared/contracts'
import { parseRoomInput, type RoomInput } from '../../shared/room-input'
import { LiveTile } from './LiveTile'
import { useBoard } from './store'
import { ActivityPanelButton, Button, Hint, HintProvider, IconButton, Modal, ThemedSelect, ToggleSwitch } from './ui'
import { AboutUpdate } from './AboutUpdate'
import { hasUpdateBadge, type UpdateState } from '../../shared/updates'
import { SidebarRoomList } from './SidebarRoomList'
import { restorePauseState } from '../../shared/playback-state'
import { qualityPreferenceOptions } from '../../shared/quality'
import { queryRoomStatuses, refreshRoomStatuses } from './room-status'
import { reconcileCanvasOrder } from '../../shared/room-order'
import { isShortcutControlTarget, isShortcutEditingTarget, resolveShortcutSettings, shortcutAction } from '../../shared/shortcuts'
import { ShortcutSettings } from './ShortcutSettings'
import { bringCardToFront, cardLayers } from '../../shared/card-layers'
import { applyLayoutGeometry, layoutBounds, normalizeLayout } from '../../shared/collision-layout'
import { ArrangeControl } from './ArrangeControl'
import { titlebarFocusEvents } from './panel-focus'
import { AccountsPanel } from './AccountsPanel'
import { normalizeVisibleLayout, visibleCards } from '../../shared/card-visibility'
import { COMMENT_PANEL_GAP, COMMENT_PANEL_WIDTH } from '../../shared/danmaku-preferences'
import { playbackSpaceEvents, type PlaybackInputState } from './playback-space'
import { AUTHOR_BILIBILI_UID } from '../../shared/author'

export function App() {
  const rooms = useBoard(state => state.rooms)
  const paused = useBoard(state => state.paused)
  const playback = useBoard(state => state.playback ?? {})
  const checkingStatus = useBoard(state => state.checkingStatus)
  const [refreshingRooms, setRefreshingRooms] = useState(false)
  const refreshInProgress = useRef(false)
  const controlsOnFocus = useBoard(state => state.controlsOnFocus)
  const shortcuts = useBoard(state => state.shortcuts)
  const avoidOverlap = useBoard(state => state.avoidOverlap)
  const arrangementGap = useBoard(state => state.arrangementGap ?? 8)
  const danmakuStyle = useBoard(state => state.danmakuStyle ?? 'comments')
  const geometryPreview = useBoard(state => state.geometryPreview)
  const geometryGesture = useBoard(state => state.geometryGesture)
  const viewport = useBoard(state => state.viewport)
  const board = useRef<HTMLDivElement>(null)
  const [addOpen, setAddOpen] = useState(false)
  const [settingsOpen, setSettingsOpen] = useState(false)
  const [shortcutsOpen, setShortcutsOpen] = useState(false)
  const [aboutOpen, setAboutOpen] = useState(false)
  const [accountsOpen, setAccountsOpen] = useState(false)
  const [update, setUpdate] = useState<UpdateState | null>(null)
  const [confirmInstall, setConfirmInstall] = useState(false)
  const sidebarOpen = useBoard(state => state.sidebarOpen ?? true)
  const setSidebarOpen = (value: boolean | ((current: boolean) => boolean)) => useBoard.getState().setSidebarOpen(typeof value === 'function' ? value(useBoard.getState().sidebarOpen ?? true) : value)
  useEffect(() => {
    let active = true
    const refresh = async () => {
      if (typeof window.peek.updates?.status !== 'function') return
      const result = await window.peek.updates.status()
      if (active && result.ok) setUpdate(result.data)
    }
    void refresh()
    // 主进程主动推送状态；轮询仅作兜底，避免进度条每次等 30 秒。
    const stop = window.peek.updates?.onChange?.(state => { if (active) setUpdate(state) })
    const timer = setInterval(() => { if (!document.hidden) void refresh() }, 30000)
    return () => { active = false; clearInterval(timer); stop?.() }
  }, [])
  const runUpdate = async (action: 'check' | 'download' | 'cancel' | 'install', closeConfirm = true) => {
    if (closeConfirm) setConfirmInstall(false)
    const result = await window.peek.updates[action]()
    if (result.ok) setUpdate(result.data)
    else setToast(result.error)
  }
  const [input, setInput] = useState('')
  const [inputError, setInputError] = useState('')
  const [inputKind, setInputKind] = useState<RoomInput['kind']>('room')
  const [adding, setAdding] = useState(false)
  const addRequest = useRef(0)
  const changeAddOpen = (open: boolean) => { addRequest.current++; setAdding(false); setAddOpen(open) }
  useEffect(() => () => { addRequest.current++ }, [])
  const defaultQuality = useBoard(state => state.defaultQuality ?? 'preview')
  const setDefaultQuality = (value: QualityPreference) => useBoard.getState().setDefaultQuality(value)
  const [selected, setSelected] = useState('')
  const [order, setOrder] = useState<string[]>([])
  const canvasOrder = useRef<string[]>([])
  const pendingCardFocus = useRef<string | null>(null)
  const playbackInput = useRef<PlaybackInputState>({ mode: 'keyboard', spaceClaimed: false })
  const openRooms = visibleCards(rooms)
  const [toast, setToast] = useState('')
  const openAuthorBilibili = async () => {
    try {
      const result = await window.peek.openAuthorBilibili()
      if (!result.ok) setToast(result.error)
    } catch { setToast('无法打开作者 B 站主页，请稍后重试') }
  }
  const [storageError, setStorageError] = useState('')
  const [canSave, setCanSave] = useState(false)
  const [viewportWidth, setViewportWidth] = useState(1200)
  const allPaused = openRooms.length > 0 && openRooms.every(room => paused[room.id])
  const activeCount = openRooms.filter(room => !paused[room.id]).length
  const refreshableCount = rooms.filter(room => paused[room.id] || playback[room.id]?.phase !== 'playing').length
  const refreshRooms = async () => {
    if (refreshInProgress.current) return
    if (typeof window.peek.checkRoomStatus !== 'function') { setToast('桌面接口尚未更新，请通过 Portkeeper 重启此实例'); return }
    refreshInProgress.current = true; setRefreshingRooms(true)
    try {
      const result = await refreshRoomStatuses()
      setToast(result.failed ? `已检查 ${result.checked} 个房间；${result.failed} 个查询失败，状态保留` : result.started ? `已检查 ${result.checked} 个房间，${result.started} 个已开播，未自动播放` : result.checked ? `已更新 ${result.checked} 个房间的开播状态，未自动播放` : '没有待刷新的房间，正在播放的直播未受影响')
    } finally { refreshInProgress.current = false; setRefreshingRooms(false) }
  }
  useEffect(() => {
    if (useBoard.getState().loaded) { setCanSave(true); return }
    let disposed = false
    void window.peek.loadWorkspace().then(result => {
      if (disposed) return
      if (result.ok) {
        const restoredPaused = restorePauseState(result.data.rooms)
        const avoidOverlap = result.data.avoidOverlap ?? false
        const arrangementGap = result.data.arrangementGap ?? 8
        const restoredRooms = avoidOverlap ? normalizeVisibleLayout(result.data.rooms, useBoard.getState().viewport, arrangementGap).rooms : result.data.rooms
        useBoard.setState({ rooms: restoredRooms, paused: restoredPaused, controlsOnFocus: result.data.controlsOnFocus ?? true, shortcuts: resolveShortcutSettings(result.data.shortcuts), avoidOverlap, arrangementGap, danmakuStyle: result.data.danmakuStyle ?? 'comments', defaultQuality: result.data.defaultQuality ?? 'preview', sidebarOpen: result.data.sidebarOpen ?? true, loaded: true }); setCanSave(true)
      } else { setStorageError(result.error); useBoard.setState({ loaded: true }) }
    })
    return () => { disposed = true }
  }, [])
  useEffect(() => {
    if (!canSave || !useBoard.getState().loaded) return
    void window.peek.saveWorkspace({ version: 1, rooms, paused, controlsOnFocus, shortcuts, avoidOverlap, arrangementGap, danmakuStyle, defaultQuality, sidebarOpen }).then(result => { if (!result.ok) setStorageError(result.error); else setStorageError('') })
  }, [rooms, paused, controlsOnFocus, shortcuts, avoidOverlap, arrangementGap, danmakuStyle, defaultQuality, sidebarOpen, canSave])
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
    const measure = () => {
      setViewportWidth(element.clientWidth)
      useBoard.getState().setViewport({ width: element.clientWidth, height: element.clientHeight })
    }
    const observer = new ResizeObserver(measure)
    measure()
    observer.observe(element)
    return () => observer.disconnect()
  }, [])
  useEffect(() => {
    const toggleSelectedPlayback = () => useBoard.getState().togglePlayback(selected)
    const pointerSpace = playbackSpaceEvents(playbackInput.current, shortcuts,
      () => addOpen || settingsOpen || aboutOpen || shortcutsOpen || accountsOpen || !!document.querySelector('[role="dialog"],.room-context-menu'), toggleSelectedPlayback)
    const shortcut = (event: KeyboardEvent) => {
      const action = shortcutAction(event, shortcuts, { editable: isShortcutEditingTarget(event.target), interactive: isShortcutControlTarget(event.target), modalOpen: addOpen || settingsOpen || aboutOpen || shortcutsOpen || accountsOpen || !!document.querySelector('[role="dialog"],[role="menu"]') })
      if (!action) return
      event.preventDefault()
      if (action === 'toggleSidebar') setSidebarOpen(open => !open)
      if (action === 'addRoom') { setInputError(''); setAddOpen(true) }
      if (action === 'togglePlayback') toggleSelectedPlayback()
    }
    // 捕获早于按钮、滑条/弹幕工具栏的React处理；不让鼠标残留焦点把Space变成按钮click。
    window.addEventListener('pointerdown', pointerSpace.pointerdown, true)
    window.addEventListener('keydown', pointerSpace.keydown, true)
    window.addEventListener('keyup', pointerSpace.keyup, true)
    window.addEventListener('blur', pointerSpace.blur)
    window.addEventListener('keydown', shortcut)
    return () => {
      window.removeEventListener('pointerdown', pointerSpace.pointerdown, true)
      window.removeEventListener('keydown', pointerSpace.keydown, true)
      window.removeEventListener('keyup', pointerSpace.keyup, true)
      window.removeEventListener('blur', pointerSpace.blur)
      window.removeEventListener('keydown', shortcut)
    }
  }, [shortcuts, selected, addOpen, settingsOpen, aboutOpen, shortcutsOpen, accountsOpen])
  const focusTile = (id: string) => { setSelected(id); setOrder(previous => bringCardToFront(previous, id)) }
  const selectSidebarRoom = (id: string) => {
    const room = useBoard.getState().rooms.find(room => room.id === id)
    if (!room) return
    if (room.cardClosed) {
      useBoard.getState().openCard(id)
      pendingCardFocus.current = id
    }
    focusTile(id)
    const tile = document.querySelector<HTMLElement>(`[data-room-id="${id}"]`)
    // Space 后续交给卡片快捷键，不再激活侧栏按钮或留下按钮焦点框。
    tile?.querySelector<HTMLElement>('.video-surface')?.focus({ preventScroll: true })
    tile?.scrollIntoView({ block: 'nearest', inline: 'nearest', behavior: 'smooth' })
  }
  useEffect(() => {
    const id = pendingCardFocus.current
    if (!id) return
    const tile = document.querySelector<HTMLElement>(`[data-room-id="${id}"]`)
    if (!tile) return
    pendingCardFocus.current = null
    tile.querySelector<HTMLElement>('.video-surface')?.focus({ preventScroll: true })
    tile.scrollIntoView({ block: 'nearest', inline: 'nearest', behavior: 'smooth' })
  }, [rooms])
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
  const collisionBounds = avoidOverlap ? geometryGesture?.bounds ?? layoutBounds(openRooms, viewport || { width: viewportWidth, height: 620 }) : null
  const commentRight = danmakuStyle === 'comments' ? Math.max(0, ...openRooms.filter(room => room.commentPreferences?.placement !== 'inside').map(room => room.x + room.width + COMMENT_PANEL_GAP + COMMENT_PANEL_WIDTH + 24)) : 0
  const worldWidth = Math.max(commentRight, collisionBounds?.width ?? Math.max(viewportWidth, ...openRooms.map(room => room.x + room.width + 48)))
  const worldHeight = collisionBounds?.height ?? Math.max(620, ...openRooms.map(room => room.y + room.height + 120))
  const displayedRooms = visibleCards(geometryPreview ? applyLayoutGeometry(rooms, geometryPreview) : rooms)
  canvasOrder.current = reconcileCanvasOrder(canvasOrder.current, displayedRooms)
  const roomById = new Map(displayedRooms.map(room => [room.id, room]))
  const canvasRooms = canvasOrder.current.map(id => roomById.get(id)!)
  const layers = cardLayers(canvasOrder.current, order)

  return <HintProvider delayDuration={500} skipDelayDuration={100}>
    <div className="app-shell">
      <header className="titlebar" {...titlebarFocusEvents}>
        <div className="brand-mark"><MonitorPlay size={18} /></div><strong className="app-name">BILI STREAM PEEK</strong>
        <span className="titlebar-spacer" />
        <div className="titlebar-actions" role="toolbar" aria-label="画布操作">
          <IconButton label="全部静音" hintSide="bottom" disabled={!rooms.length} onClick={() => { rooms.forEach(room => useBoard.getState().update(room.id, { muted: true })); setToast('所有窗口已静音') }}><VolumeX size={16} /></IconButton>
          <IconButton label={allPaused ? '全部播放' : '全部暂停'} hintSide="bottom" disabled={!openRooms.length} onClick={() => useBoard.getState().pauseAll(!allPaused)}>{allPaused ? <Play size={15} /> : <Pause size={15} />}</IconButton>
          <ArrangeControl gap={arrangementGap} disabled={!openRooms.length} onArrange={gap => { useBoard.getState().arrange(viewportWidth, gap); setToast('已自动排列窗口') }} />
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
          <ActivityPanelButton label="账号" open={accountsOpen} data-accounts-trigger onClick={() => { setSettingsOpen(false); setAboutOpen(false); setShortcutsOpen(false); setAccountsOpen(true) }}><UserRound size={21} /></ActivityPanelButton>
          <ActivityPanelButton label="快捷键" open={shortcutsOpen} data-shortcuts-trigger onClick={() => { setAccountsOpen(false); setSettingsOpen(false); setAboutOpen(false); setShortcutsOpen(true) }}><Keyboard size={21} /></ActivityPanelButton>
          <ActivityPanelButton label="设置" open={settingsOpen} data-settings-trigger onClick={() => { setAccountsOpen(false); setShortcutsOpen(false); setAboutOpen(false); setSettingsOpen(true) }}><Settings size={21} /></ActivityPanelButton>
          <ActivityPanelButton label="关于" open={aboutOpen} badge={!!update && hasUpdateBadge(update)} data-about-trigger onClick={() => { setAccountsOpen(false); setShortcutsOpen(false); setSettingsOpen(false); setAboutOpen(true) }}><Info size={21} /></ActivityPanelButton>
        </nav>
        <aside id="room-sidebar" className="sidebar" aria-label="直播间" hidden={!sidebarOpen}>
          <div className="sidebar-section-title"><h2>直播间</h2><span>{rooms.length} / {MAX_ROOMS}</span></div>
          <div className="sidebar-actions" role="toolbar" aria-label="直播间操作"><IconButton label="刷新直播间" hint={<><strong className="tooltip-title">刷新直播间</strong><span className="tooltip-description">更新未在正常播放的直播间开播状态，包括已开播、未开播和待查询的房间。不会自动播放或打断正在播放的直播。</span></>} hintSide="right" hintDelayDuration={50} hintClassName="sidebar-action-hint" disabled={!refreshableCount || refreshingRooms || Object.values(checkingStatus).some(Boolean)} aria-busy={refreshingRooms} onClick={() => { void refreshRooms() }}><RefreshCw size={15} className={refreshingRooms ? 'spin' : ''} /></IconButton></div>
          <SidebarRoomList selected={selected} onSelect={selectSidebarRoom} />
        </aside>
        <main className="workspace-main" aria-label="直播画布">
          {storageError && <div className="persistent-error" role="alert">{storageError}</div>}
          <div className="canvas-viewport" ref={board} data-testid="canvas-viewport">
            <div className="canvas-world" style={{ width: worldWidth, height: worldHeight }}>
              {rooms.length === 0 && <div className="empty-state"><div className="empty-grid"><div /><div /><div /><div /></div><div className="empty-symbol"><MonitorPlay size={32} strokeWidth={1.5} /></div><span className="empty-kicker">一张画布，多个直播</span><h2>把想看的直播放在一起</h2><p>添加直播间 ID，即可开始预览。<br />自由拖动和缩放，让每一路画面各就其位。</p><Button variant="primary" onClick={() => setAddOpen(true)}><Plus size={17} />添加第一个直播间</Button><span className="keyboard-hint"><kbd>Ctrl</kbd> + <kbd>K</kbd> 快速添加</span></div>}
              {rooms.length > 0 && openRooms.length === 0 && <div className="empty-state"><div className="empty-symbol"><MonitorPlay size={32} strokeWidth={1.5} /></div><h2>卡片已全部收起</h2><p>点击左侧直播间条目重新打开卡片。<br />重新打开后保持暂停，按播放或 Space 继续。</p></div>}
              {canvasRooms.map(room => <LiveTile key={room.id} room={room} selected={selected === room.id} zIndex={layers.get(room.id)!} onFocus={() => focusTile(room.id)} />)}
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
          <div className="info-callout"><ShieldCheck size={16} /><p>默认匿名 Peek，不主动进房。<br />只有点击卡片进房按钮才使用所选账号；平台仍可能记录媒体请求。</p></div>
          <div className="modal-actions"><Button type="button" onClick={() => changeAddOpen(false)}>取消</Button><Button variant="primary" type="submit" disabled={adding}><Plus size={16} />{adding ? '正在查询…' : '添加并播放'}</Button></div>
        </form>
      </Modal>
      <Modal open={accountsOpen} onOpenChange={setAccountsOpen} title="账号" className="accounts-modal" restoreFocusSelector="[data-accounts-trigger]">
        {accountsOpen && <AccountsPanel />}
      </Modal>
      <Modal open={shortcutsOpen} onOpenChange={setShortcutsOpen} title="快捷键" restoreFocusSelector="[data-shortcuts-trigger]" onEscapeKeyDown={event => { if (event.target instanceof Element && event.target.closest('[data-shortcut-recorder][aria-pressed="true"]')) event.preventDefault() }}>
        <ShortcutSettings />
      </Modal>
      <Modal open={settingsOpen} onOpenChange={setSettingsOpen} title="设置" className="settings-modal" restoreFocusSelector="[data-settings-trigger]">
        <div className="settings-list">
          <Hint delayDuration={50} className="settings-hint" label="用于新添加窗口的首次选流，之后只显示当前直播实际可用的档位。" side="top"><div className="settings-row settings-preference"><strong>新窗口选流策略</strong><ThemedSelect label="默认画质" contentClassName="settings-select" value={defaultQuality} onChange={value => setDefaultQuality(value as QualityPreference)} options={qualityPreferenceOptions} /></div></Hint>
          <Hint delayDuration={50} className="settings-hint" label="评论列表默认显示在每张直播卡片右侧；也可切换为滚动弹幕。切换样式不改变播放、账号或游客连接。" side="top"><div className="settings-row settings-preference"><strong>弹幕样式</strong><ThemedSelect label="弹幕样式" contentClassName="settings-select" value={danmakuStyle} onChange={value => useBoard.getState().setDanmakuStyle(value as 'overlay' | 'comments')} options={[{ value: 'comments', label: '评论列表（默认）' }, { value: 'overlay', label: '滚动弹幕' }]} /></div></Hint>
          <Hint delayDuration={50} className="settings-hint" label="开启后，仅正常播放的卡片在鼠标移入或键盘聚焦时显示控件；暂停、连接中、缓冲及播放失败时始终显示。关闭后所有卡片常显，控件均覆盖在画面内。" side="top"><div className="settings-row settings-toggle"><strong>卡片控件在聚焦时显示</strong><ToggleSwitch label="卡片控件在聚焦时显示" checked={controlsOnFocus} onCheckedChange={value => useBoard.getState().setControlsOnFocus(value)} /></div></Hint>
          <Hint delayDuration={50} className="settings-hint" side="top" label={<><strong className="tooltip-warning">实验性功能，可能效果不佳。</strong><span>开启时先整理已有重叠或越界。拖动、缩放会沿操作方向推开其他卡片；到边缘时按比例缩小，达到最小尺寸则限制操作。松手保存，Esc取消，不改变播放状态。</span></>}><div className="settings-row settings-toggle"><strong>卡片避免重叠</strong><ToggleSwitch label="卡片避免重叠" checked={!!avoidOverlap} onCheckedChange={value => { useBoard.getState().setAvoidOverlap(value); if (value) setToast('已启用避免重叠，必要时已整理布局') }} /></div></Hint>
        </div>
      </Modal>
      <Modal open={aboutOpen} onOpenChange={setAboutOpen} title="关于" restoreFocusSelector="[data-about-trigger]">
        <div className="about-identity"><div className="about-symbol"><MonitorPlay size={29} strokeWidth={1.5} /></div><strong>BILI STREAM PEEK</strong><p>多直播画布</p></div>
        <dl className="about-details">
          <div><dt>版本</dt><dd>{version}</dd></div>
          <div><dt>技术栈</dt><dd>Electron · React · TypeScript</dd></div>
          <div><dt>作者 B 站</dt><dd><Button variant="ghost" className="about-author-link" aria-label={`打开作者 B 站主页，UID ${AUTHOR_BILIBILI_UID}`} onClick={() => { void openAuthorBilibili() }}><span>个人主页 · UID {AUTHOR_BILIBILI_UID}</span><ExternalLink size={12} aria-hidden="true" /></Button></dd></div>
        </dl>
        {update && <AboutUpdate state={update} confirming={confirmInstall} onCheck={() => { void runUpdate('check') }} onDownload={() => { void runUpdate('download') }} onCancel={() => { void runUpdate('cancel') }} onRequestInstall={() => setConfirmInstall(true)} onConfirmInstall={() => { void runUpdate('install', false) }} onCancelConfirm={() => setConfirmInstall(false)} />}
      </Modal>
      {toast && <div className="toast" role="status"><ShieldCheck size={16} />{toast}</div>}
    </div>
  </HintProvider>
}
