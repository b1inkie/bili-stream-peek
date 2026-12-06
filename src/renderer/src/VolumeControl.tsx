import { useEffect, useId, useRef, useState } from 'react'
import { Volume2, VolumeX } from 'lucide-react'

/** 可交互的音量浮层，不使用非交互 Tooltip；悬停或聚焦显示，不抢焦点。 */
export function VolumeControl({ roomId, muted, volume, onMute, onVolume }: {
  roomId: string; muted: boolean; volume: number; onMute: () => void; onVolume: (volume: number) => void
}) {
  const [open, setOpen] = useState(false)
  const [sliderHeight, setSliderHeight] = useState(100)
  const container = useRef<HTMLDivElement>(null)
  const button = useRef<HTMLButtonElement>(null)
  const skipFocus = useRef(false)
  const adjusting = useRef(false)
  const changed = useRef(false)
  const panelId = useId()
  const label = muted ? `开启声音 ${roomId}` : `静音 ${roomId}`
  const show = () => {
    const top = button.current?.getBoundingClientRect().top ?? 250
    const surfaceTop = container.current?.closest('.video-surface')?.getBoundingClientRect().top ?? 0
    setSliderHeight(Math.max(40, Math.min(100, top - surfaceTop - 50)))
    setOpen(true)
  }
  const close = () => {
    adjusting.current = false
    changed.current = false
    if (container.current?.contains(document.activeElement) && document.activeElement !== button.current) {
      skipFocus.current = true
      button.current?.focus()
    }
    setOpen(false)
  }

  useEffect(() => {
    if (!open) return
    const outside = (event: PointerEvent) => {
      if (event.target instanceof Node && !container.current?.contains(event.target)) close()
    }
    const escape = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return
      event.preventDefault()
      event.stopPropagation()
      close()
    }
    document.addEventListener('pointerdown', outside, true)
    document.addEventListener('keydown', escape, true)
    return () => { document.removeEventListener('pointerdown', outside, true); document.removeEventListener('keydown', escape, true) }
  }, [open])

  return <div ref={container} className="volume-control"
    onPointerEnter={show}
    onPointerLeave={() => {
      if (!adjusting.current && !container.current?.contains(document.activeElement)) setOpen(false)
    }}
    onBlurCapture={event => {
      if (!(event.relatedTarget instanceof Node) || !container.current?.contains(event.relatedTarget)) {
        if (!adjusting.current) setOpen(false)
      }
    }}>
    <button ref={button} className="icon-button" aria-label={label} aria-expanded={open} aria-controls={open ? panelId : undefined}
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
  </div>
}
