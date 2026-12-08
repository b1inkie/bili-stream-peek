import { useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react'
import { createPortal } from 'react-dom'
import { CircleDashed, Menu, ScanEye, X } from 'lucide-react'
import { roomDisplayName } from '../../shared/room-name'
import { sidebarStatus, sidebarStatusLabel, type SidebarStatus } from '../../shared/live-status'
import { qualityFeedback } from '../../shared/quality'
import { roomDragPreviewPosition, roomDragScrollSpeed, roomDropTarget, type RoomDragPreview, type RoomDropTarget } from '../../shared/room-order'
import { useBoard } from './store'
import { Hint } from './ui'
import { RoomContextMenu, type RoomContextMenuState } from './RoomContextMenu'
import { observeRoomEntries, useRoomEntries } from './room-entry-state'
import { RoomPresenceIcon } from './RoomPresenceIcon'

interface DragPreview extends RoomDragPreview { name: string; indicator: SidebarStatus }

export function RoomStatusIcon({ status }: { status: SidebarStatus }) {
  return <span className={`sidebar-live-status ${status}`} role="img" aria-label={sidebarStatusLabel[status]}>{status === 'entered' || status === 'entered-playing' || status === 'entered-paused' ? <RoomPresenceIcon status={status} /> : status === 'offline' ? <X size={15} strokeWidth={2.5} /> : status === 'playing' ? <ScanEye size={16} strokeWidth={1.8} /> : status === 'live' ? <span className="live-blue-dot" /> : <CircleDashed size={12} />}</span>
}
interface DragSession {
  id: string
  pointerId: number
  handle: HTMLButtonElement
  startX: number
  startY: number
  x: number
  y: number
  active: boolean
  preview: DragPreview
  target: RoomDropTarget | null
  frame: number
  previousFrame: number
}

export function SidebarRoomList({ selected, onSelect }: { selected: string; onSelect: (id: string) => void }) {
  const rooms = useBoard(state => state.rooms)
  const paused = useBoard(state => state.paused)
  const playback = useBoard(state => state.playback)
  const liveStatuses = useBoard(state => state.liveStatuses)
  const entries = useRoomEntries(state => state.entries)
  const list = useRef<HTMLDivElement>(null)
  const session = useRef<DragSession | null>(null)
  const [dragging, setDragging] = useState<string | null>(null)
  const [target, setTarget] = useState<RoomDropTarget | null>(null)
  const [announcement, setAnnouncement] = useState('')
  const [preview, setPreview] = useState<DragPreview | null>(null)
  const previewElement = useRef<HTMLDivElement>(null)
  const [contextMenu, setContextMenu] = useState<RoomContextMenuState | null>(null)
  const [copyNotice, setCopyNotice] = useState('')
  useEffect(() => observeRoomEntries(), [])
  useEffect(() => {
    if (!copyNotice) return
    const timer = setTimeout(() => setCopyNotice(''), 3500)
    return () => clearTimeout(timer)
  }, [copyNotice])
  useEffect(() => {
    if (contextMenu && !rooms.some(room => room.id === contextMenu.roomId)) setContextMenu(null)
  }, [rooms, contextMenu])
  const positionPreview = (drag: DragSession) => {
    if (!previewElement.current) return
    const { x, y } = roomDragPreviewPosition(drag.x, drag.y, drag.preview)
    previewElement.current.style.transform = `translate3d(${x}px, ${y}px, 0)`
  }
  const announce = (id: string) => {
    const current = useBoard.getState().rooms
    const index = current.findIndex(room => room.id === id)
    if (index >= 0) setAnnouncement(`${roomDisplayName(current[index])}，第 ${index + 1} 位，共 ${current.length} 个直播间`)
  }

  const updateTarget = (drag: DragSession) => {
    const element = list.current
    if (!element) return
    const viewport = element.getBoundingClientRect()
    let next: RoomDropTarget | null = null
    if (drag.x >= viewport.left && drag.x <= viewport.right) {
      const rows = Array.from(element.querySelectorAll<HTMLElement>('[data-sidebar-room]')).map(row => {
        const rect = row.getBoundingClientRect()
        return { id: row.dataset.sidebarRoom!, top: rect.top, bottom: rect.bottom }
      })
      next = roomDropTarget(drag.id, drag.y, rows)
    }
    if (drag.target?.id !== next?.id || drag.target?.edge !== next?.edge) {
      drag.target = next
      setTarget(next)
    }
  }
  const finishDrag = (commit: boolean, updateUI = true) => {
    const drag = session.current
    if (!drag) return
    session.current = null
    cancelAnimationFrame(drag.frame)
    if (drag.handle.hasPointerCapture(drag.pointerId)) drag.handle.releasePointerCapture(drag.pointerId)
    document.documentElement.classList.remove('room-order-dragging')
    if (commit && drag.active && drag.target) {
      useBoard.getState().reorder(drag.id, drag.target.id, drag.target.edge)
      announce(drag.id)
    }
    if (updateUI) { setDragging(null); setTarget(null); setPreview(null) }
  }
  const scrollFrame = (time: number) => {
    const drag = session.current, element = list.current
    if (!drag?.active || !element) return
    const rect = element.getBoundingClientRect()
    const elapsed = drag.previousFrame ? Math.min(32, time - drag.previousFrame) : 16
    drag.previousFrame = time
    if (drag.x >= rect.left && drag.x <= rect.right) {
      const speed = roomDragScrollSpeed(drag.y, rect.top, rect.bottom)
      if (speed) element.scrollTop += speed * elapsed / 1000
    }
    positionPreview(drag)
    updateTarget(drag)
    drag.frame = requestAnimationFrame(scrollFrame)
  }
  const beginDrag = (event: ReactPointerEvent<HTMLButtonElement>, id: string) => {
    if (!event.isPrimary || event.button !== 0 || session.current || rooms.length < 2) return
    setContextMenu(null)
    event.preventDefault()
    const handle = event.currentTarget
    const row = handle.closest<HTMLElement>('[data-sidebar-room]')
    const room = rooms.find(item => item.id === id)
    if (!row || !room) return
    const rect = row.getBoundingClientRect()
    const preview: DragPreview = {
      width: rect.width, height: rect.height, offsetX: event.clientX - rect.left, offsetY: event.clientY - rect.top,
      name: roomDisplayName(room), indicator: sidebarStatus(liveStatuses[id]?.state, playback[id]?.phase, !!paused[id], !room.cardClosed ? entries[id]?.phase : undefined)
    }
    handle.focus({ preventScroll: true })
    handle.setPointerCapture(event.pointerId)
    session.current = { id, pointerId: event.pointerId, handle, startX: event.clientX, startY: event.clientY, x: event.clientX, y: event.clientY, active: false, preview, target: null, frame: 0, previousFrame: 0 }
  }
  const moveDrag = (event: ReactPointerEvent<HTMLButtonElement>) => {
    const drag = session.current
    if (!drag || drag.pointerId !== event.pointerId) return
    event.preventDefault()
    drag.x = event.clientX; drag.y = event.clientY
    if (!drag.active) {
      if (Math.hypot(drag.x - drag.startX, drag.y - drag.startY) < 4) return
      drag.active = true
      setDragging(drag.id)
      setPreview(drag.preview)
      document.documentElement.classList.add('room-order-dragging')
      drag.frame = requestAnimationFrame(scrollFrame)
    }
    positionPreview(drag)
    updateTarget(drag)
  }
  useEffect(() => {
    const cancel = () => finishDrag(false)
    const escape = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && session.current) { event.preventDefault(); event.stopPropagation(); cancel() }
    }
    const visibility = () => { if (document.hidden) cancel() }
    window.addEventListener('blur', cancel)
    document.addEventListener('keydown', escape, true)
    document.addEventListener('visibilitychange', visibility)
    return () => {
      window.removeEventListener('blur', cancel)
      document.removeEventListener('keydown', escape, true)
      document.removeEventListener('visibilitychange', visibility)
      finishDrag(false, false)
    }
  }, [])

  return <div ref={list} className={`room-list ${dragging ? 'is-sorting' : ''}`}>
    {rooms.length === 0 ? <div className="room-list-empty">还没有添加直播间</div> : rooms.map((room, index) => {
      const status = playback[room.id]
      const entry = !room.cardClosed ? entries[room.id] : undefined
      const indicator = sidebarStatus(liveStatuses[room.id]?.state, status?.phase, !!paused[room.id], entry?.phase)
      const stateLabel = sidebarStatusLabel[indicator]
      const edge = target?.id === room.id ? target.edge : undefined
      return <div key={room.id} data-sidebar-room={room.id}
        className={`room-list-item ${selected === room.id ? 'selected' : ''} ${dragging === room.id ? 'is-dragging' : ''} ${edge ? `drop-${edge}` : ''}`}
        onContextMenu={event => {
          event.preventDefault()
          if (session.current) return
          const opener = event.currentTarget.querySelector<HTMLButtonElement>('.room-list-focus')
          const rect = event.currentTarget.getBoundingClientRect()
          setContextMenu({ roomId: room.id, x: event.clientX || rect.right, y: event.clientY || rect.top, opener })
        }}
        onKeyDown={event => {
          if (event.key !== 'ContextMenu' && !(event.shiftKey && event.key === 'F10')) return
          event.preventDefault(); event.stopPropagation()
          if (session.current) return
          const opener = event.currentTarget.querySelector<HTMLButtonElement>('.room-list-focus')
          const rect = event.currentTarget.getBoundingClientRect()
          setContextMenu({ roomId: room.id, x: rect.right, y: rect.top, opener })
        }}>
        <Hint label="拖动排序" side="right" disabled={!!dragging || !!contextMenu}>
          <button type="button" className="room-drag-handle" aria-label={`调整${roomDisplayName(room)}的顺序`} aria-keyshortcuts="ArrowUp ArrowDown Home End"
            disabled={rooms.length < 2} draggable={false}
            onPointerDown={event => beginDrag(event, room.id)} onPointerMove={moveDrag}
            onPointerUp={event => {
              const drag = session.current
              if (!drag || drag.pointerId !== event.pointerId) return
              event.preventDefault()
              drag.x = event.clientX; drag.y = event.clientY
              if (drag.active) updateTarget(drag)
              finishDrag(true)
            }}
            onPointerCancel={() => finishDrag(false)} onLostPointerCapture={() => finishDrag(false)}
            onDragStart={event => event.preventDefault()} onClick={event => event.preventDefault()}
            onKeyDown={event => {
              if (!['ArrowUp', 'ArrowDown', 'Home', 'End'].includes(event.key)) return
              if (session.current) { event.preventDefault(); return }
              event.preventDefault()
              const next = event.key === 'Home' ? 0 : event.key === 'End' ? rooms.length - 1 : index + (event.key === 'ArrowUp' ? -1 : 1)
              if (next < 0 || next >= rooms.length || next === index) return
              useBoard.getState().reorder(room.id, rooms[next].id, next < index ? 'before' : 'after')
              announce(room.id)
            }}><Menu size={15} /></button>
        </Hint>
        <Hint side="right" className="room-details-tooltip" disabled={!!dragging || !!contextMenu} label={<div className="room-details"><strong>{roomDisplayName(room)}</strong><dl><div><dt>标题</dt><dd>{room.title || '暂未获取'}</dd></div><div><dt>房间号</dt><dd>{room.id}</dd></div><div><dt>状态</dt><dd className={`room-status-value ${indicator}`}>{stateLabel}</dd></div>{entry?.phase === 'entered' && <div><dt>进房账号</dt><dd>{entry.accountName}</dd></div>}<div><dt>画质</dt><dd>{qualityFeedback(status?.quality, !!paused[room.id])}</dd></div></dl></div>}>
          <button type="button" className="room-list-focus" aria-current={selected === room.id ? 'true' : undefined} aria-haspopup="menu" aria-expanded={contextMenu?.roomId === room.id}
            onPointerMove={event => { delete event.currentTarget.dataset.suppressHint }} onBlur={event => { delete event.currentTarget.dataset.suppressHint }} onClick={() => onSelect(room.id)}>
            <span className="room-list-name">{roomDisplayName(room)}</span><RoomStatusIcon status={indicator} />
          </button>
        </Hint>
      </div>
    })}
    <span className="sr-only" role="status" aria-live="polite">{announcement}</span>
    {contextMenu && <RoomContextMenu key={`${contextMenu.roomId}-${contextMenu.x}-${contextMenu.y}`} menu={contextMenu} onClose={() => setContextMenu(null)} onNotice={setCopyNotice} onDelete={id => useBoard.getState().remove(id)} />}
    {copyNotice && createPortal(<div className="toast" role="status">{copyNotice}</div>, document.body)}
    {preview && createPortal(<div className="room-list-item room-drag-preview" aria-hidden="true" style={{ width: preview.width, height: preview.height }}
      ref={element => { previewElement.current = element; if (element && session.current) positionPreview(session.current) }}>
      <span className="room-drag-handle"><Menu size={15} /></span>
      <div className="room-list-focus"><span className="room-list-name">{preview.name}</span><RoomStatusIcon status={preview.indicator} /></div>
    </div>, document.body)}
  </div>
}
