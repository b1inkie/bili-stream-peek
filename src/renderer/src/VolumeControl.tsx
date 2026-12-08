import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { Volume2, VolumeX } from 'lucide-react'
import { volumeMenuPosition } from '../../shared/menu-position'
import { recordButtonInput, restorePanelFocus } from './panel-focus'

/** 上方调节音量、下方选择声音操作；悬停或聚焦显示，不抢焦点。 */
export function VolumeControl({ roomId, muted, volume, onMute, onSolo, onVolume }: {
  roomId: string; muted: boolean; volume: number; onMute: () => void; onSolo: () => void; onVolume: (volume: number) => void
}) {
  const [open, setOpen] = useState(false)
  const [sliderHeight, setSliderHeight] = useState(100)
  const [menuPosition, setMenuPosition] = useState({ x: 0, y: 0 })
  const container = useRef<HTMLDivElement>(null)
  const button = useRef<HTMLButtonElement>(null)
  const menu = useRef<HTMLDivElement>(null)
  const leaveTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  const skipFocus = useRef(false)
  const adjusting = useRef(false)
  const changed = useRef(false)
  const panelId = useId()
  const menuId = `${panelId}-menu`
  const contains = (target: Node | null) => !!target && (!!container.current?.contains(target) || !!menu.current?.contains(target))
  const cancelLeave = () => { clearTimeout(leaveTimer.current); leaveTimer.current = undefined }
  const label = muted ? `开启声音 ${roomId}` : `静音 ${roomId}`
  const show = () => {
    cancelLeave()
    const top = button.current?.getBoundingClientRect().top ?? 250
    const surfaceTop = container.current?.closest('.video-surface')?.getBoundingClientRect().top ?? 0
    setSliderHeight(Math.max(40, Math.min(100, top - surfaceTop - 50)))
    setOpen(true)
  }
  const close = (restore = true) => {
    cancelLeave()
    adjusting.current = false
    changed.current = false
    if (restore && contains(document.activeElement) && document.activeElement !== button.current) {
      skipFocus.current = true
      restorePanelFocus(button.current, button.current?.dataset.panelInput === 'pointer' ? 'pointer' : 'keyboard')
    }
    setOpen(false)
  }
  const leave = () => {
    cancelLeave()
    if (!adjusting.current && !contains(document.activeElement)) leaveTimer.current = setTimeout(() => close(false), 150)
  }
  const blur = (target: EventTarget | null) => {
    if (!(target instanceof Node) || !contains(target)) {
      if (!adjusting.current) close(false)
    }
  }
  useLayoutEffect(() => {
    if (!open || !button.current || !menu.current) return
    const rect = menu.current.getBoundingClientRect()
    setMenuPosition(volumeMenuPosition(button.current.getBoundingClientRect(), { width: window.innerWidth, height: window.innerHeight }, rect.width, rect.height))
  }, [open])
  useEffect(() => () => cancelLeave(), [])
  useEffect(() => {
    if (!open) return
    const outside = (event: PointerEvent) => {
      if (event.target instanceof Node && !contains(event.target)) close(false)
    }
    const escape = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return
      recordButtonInput(button.current, 'keyboard')
      event.preventDefault()
      event.stopPropagation()
      close()
    }
    const dismiss = () => close(false)
    const scroll = (event: Event) => { if (event.target instanceof Node && !menu.current?.contains(event.target)) close(false) }
    document.addEventListener('pointerdown', outside, true)
    document.addEventListener('keydown', escape, true)
    document.addEventListener('scroll', scroll, true)
    window.addEventListener('blur', dismiss)
    window.addEventListener('resize', dismiss)
    return () => {
      document.removeEventListener('pointerdown', outside, true)
      document.removeEventListener('keydown', escape, true)
      document.removeEventListener('scroll', scroll, true)
      window.removeEventListener('blur', dismiss)
      window.removeEventListener('resize', dismiss)
    }
  }, [open])

  return <div ref={container} className="volume-control"
    onPointerEnter={show} onPointerLeave={leave} onBlurCapture={event => blur(event.relatedTarget)}
    onPointerDownCapture={() => recordButtonInput(button.current, 'pointer')}
    onClickCapture={event => recordButtonInput(button.current, event.detail === 0 ? 'keyboard' : 'pointer')}
    onKeyDown={event => {
      recordButtonInput(button.current, 'keyboard')
      if (event.target !== button.current || !['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) return
      event.preventDefault(); event.stopPropagation(); show()
      requestAnimationFrame(() => menu.current?.querySelector<HTMLButtonElement>('[role="menuitem"]')?.focus({ preventScroll: true }))
    }}>
    <button ref={button} type="button" className="icon-button" aria-label={label} aria-haspopup="menu" aria-expanded={open} aria-controls={open ? `${panelId} ${menuId}` : undefined}
      onPointerEnter={show}
      onFocus={() => { if (skipFocus.current) skipFocus.current = false; else show() }} onClick={() => { onMute(); close() }}>
      {muted ? <VolumeX size={16} /> : <Volume2 size={16} />}
    </button>
    {open && <div id={panelId} className="volume-popover" role="group" aria-label={`音量调节 ${roomId}`}>
      <input className="volume-slider" style={{ height: sliderHeight }} type="range" min="0" max="1" step="0.05" value={volume}
        onPointerDown={() => { adjusting.current = true; changed.current = false }}
        onPointerUp={() => close()} onPointerCancel={() => close()}
        onChange={event => { changed.current = true; onVolume(Number(event.target.value)) }}
        onKeyUp={event => { if (changed.current && ['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'PageUp', 'PageDown', 'Home', 'End'].includes(event.key)) close() }}
        aria-label={`音量 ${roomId}`} aria-orientation="vertical"
        aria-valuetext={`${Math.round(volume * 100)}%${muted ? '，已静音' : ''}`} />
      <output aria-hidden="true">{Math.round(volume * 100)}%</output>
    </div>}
    {open && createPortal(<div ref={menu} id={menuId} className="volume-action-menu" role="menu" aria-label={`声音操作 ${roomId}`}
      style={{ left: menuPosition.x, top: menuPosition.y }} onPointerEnter={cancelLeave} onPointerLeave={leave}
      onBlurCapture={event => blur(event.relatedTarget)} onKeyDown={event => {
        recordButtonInput(button.current, 'keyboard')
        if (event.key === 'Tab') { event.preventDefault(); event.stopPropagation(); close(); return }
        if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) return
        event.preventDefault(); event.stopPropagation()
        menu.current?.querySelector<HTMLButtonElement>('[role="menuitem"]')?.focus({ preventScroll: true })
      }}>
      <button type="button" role="menuitem" tabIndex={-1} className="volume-action" onClick={() => { onSolo(); close() }}>
        <Volume2 size={15} /><span>仅此直播间有声</span>
      </button>
    </div>, document.body)}
  </div>
}
