import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent } from 'react'
import { createPortal } from 'react-dom'
import { Copy, Link, Trash2, UserRound } from 'lucide-react'
import { roomAddressActions, type RoomAddressKind } from '../../shared/room-address'
import { roomMenuHintPosition, roomMenuPosition } from '../../shared/menu-position'

export interface RoomContextMenuState { roomId: string; x: number; y: number; opener: HTMLButtonElement | null }
const menuActions = [...roomAddressActions, { kind: 'delete' as const, label: '删除直播间', hint: '从列表中永久删除这个直播间，同时关闭卡片并停止媒体；再次观看需重新添加。' }]

/** 复制或明确删除房间；提示在菜单侧面，不遮挡当前菜单项。 */
export function RoomContextMenu({ menu, onClose, onNotice, onDelete }: {
  menu: RoomContextMenuState; onClose: () => void; onNotice: (message: string) => void; onDelete: (id: string) => void
}) {
  const element = useRef<HTMLDivElement>(null)
  const [position, setPosition] = useState({ x: menu.x, y: menu.y })
  const [hint, setHint] = useState<{ index: number; x: number; y: number; width: number } | null>(null)
  const closed = useRef(false)
  const lastPointer = useRef({ x: menu.x, y: menu.y })
  const close = (restoreFocus: boolean) => {
    if (closed.current) return
    closed.current = true
    onClose()
    if (restoreFocus) queueMicrotask(() => {
      if (menu.opener?.isConnected) {
        menu.opener.dataset.suppressHint = 'true'
        menu.opener.focus({ preventScroll: true })
      }
    })
  }
  const items = () => Array.from(element.current?.querySelectorAll<HTMLButtonElement>('[role="menuitem"]') || [])
  const showHint = (index: number, row: HTMLButtonElement) => {
    if (!element.current) return
    const placement = roomMenuHintPosition(element.current.getBoundingClientRect(), row.getBoundingClientRect(), { width: window.innerWidth, height: window.innerHeight })
    setHint(placement ? { index, ...placement } : null)
  }
  useLayoutEffect(() => {
    if (!element.current) return
    const rect = element.current.getBoundingClientRect()
    setPosition(roomMenuPosition(menu.x, menu.y, { width: window.innerWidth, height: window.innerHeight }, rect.width, rect.height))
  }, [menu.x, menu.y])
  useEffect(() => {
    // 打开时只聚焦菜单容器，不自动聚焦首项或弹出它的说明。
    element.current?.focus({ preventScroll: true })
    const outside = (event: PointerEvent) => { if (event.target instanceof Node && !element.current?.contains(event.target)) close(false) }
    const blur = () => close(false)
    const scroll = (event: Event) => { if (event.target instanceof Node && !element.current?.contains(event.target)) close(false) }
    window.addEventListener('blur', blur)
    window.addEventListener('resize', blur)
    document.addEventListener('pointerdown', outside, true)
    document.addEventListener('scroll', scroll, true)
    return () => {
      window.removeEventListener('blur', blur)
      window.removeEventListener('resize', blur)
      document.removeEventListener('pointerdown', outside, true)
      document.removeEventListener('scroll', scroll, true)
    }
  }, [])
  const copy = (kind: RoomAddressKind) => {
    if (closed.current) return
    close(true)
    void (async () => {
      try {
        if (typeof window.peek.copyRoomAddress !== 'function') { onNotice('桌面接口尚未更新，请通过 Portkeeper 重启此实例'); return }
        const result = await window.peek.copyRoomAddress({ roomId: menu.roomId, kind })
        onNotice(result.ok ? (kind === 'room' ? '已复制直播间地址' : '已复制空间地址') : result.error)
      } catch { onNotice('地址复制失败，请稍后重试') }
    })()
  }
  const deleteRoom = () => {
    if (closed.current) return
    close(false)
    onDelete(menu.roomId)
    onNotice('已删除直播间')
  }
  const keydown = (event: KeyboardEvent<HTMLDivElement>) => {
    const choices = items(), current = choices.findIndex(item => item === document.activeElement)
    if (['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) {
      event.preventDefault(); event.stopPropagation()
      const index = event.key === 'Home' ? 0 : event.key === 'End' ? choices.length - 1 : current < 0 ? (event.key === 'ArrowUp' ? choices.length - 1 : 0) : (current + (event.key === 'ArrowDown' ? 1 : -1) + choices.length) % choices.length
      choices[index]?.focus({ preventScroll: true })
      if (choices[index]) showHint(index, choices[index])
    } else if (event.key === 'Escape' || event.key === 'Tab') {
      event.preventDefault(); event.stopPropagation(); close(true)
    }
  }
  return createPortal(<>
    <div ref={element} className="room-context-menu" role="menu" aria-label="直播间菜单" tabIndex={-1} style={{ left: position.x, top: position.y }}
      onKeyDown={keydown} onContextMenu={event => { event.preventDefault(); event.stopPropagation() }} onPointerLeave={() => setHint(null)}
      onBlur={event => { if (event.relatedTarget instanceof Node && !event.currentTarget.contains(event.relatedTarget)) close(false) }}>
      {menuActions.map((action, index) => <button type="button" role="menuitem" tabIndex={-1} key={action.kind} className={`room-context-item ${action.kind === 'delete' ? 'is-danger' : ''}`}
        aria-describedby={hint?.index === index ? 'room-menu-hint' : undefined}
        onPointerMove={event => {
          if (event.clientX === lastPointer.current.x && event.clientY === lastPointer.current.y) return
          lastPointer.current = { x: event.clientX, y: event.clientY }
          event.currentTarget.focus({ preventScroll: true })
          showHint(index, event.currentTarget)
        }} onFocus={event => showHint(index, event.currentTarget)}
        onClick={() => action.kind === 'delete' ? deleteRoom() : copy(action.kind)}>{action.kind === 'room' ? <Link size={15} /> : action.kind === 'space' ? <UserRound size={15} /> : <Trash2 size={15} />}<span>{action.label}</span>{action.kind !== 'delete' && <Copy size={13} className="context-copy-icon" />}</button>) }
    </div>
    {hint && <div id="room-menu-hint" className="tooltip room-menu-hint" role="tooltip" style={{ left: hint.x, top: hint.y, width: hint.width }}>{menuActions[hint.index].hint}</div>}
  </>, document.body)
}
