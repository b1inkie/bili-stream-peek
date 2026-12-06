import { useEffect, useId, useRef, useState } from 'react'
import { Check, Monitor } from 'lucide-react'
import type { QualityLevel } from '../../shared/contracts'
import { streamMediaInfoLines, type StreamMediaInfo } from '../../shared/media-info'

/** 悬停或聚焦展示真实档位，不抢焦点，也不因展开而取流。 */
export function QualityControl({ roomId, levels, selectedQn, description, onChange, mediaInfo, actualLabel, snapshot = false }: {
  roomId: string; levels: QualityLevel[]; selectedQn?: number; description: string; onChange: (qn: number) => void; mediaInfo?: StreamMediaInfo; actualLabel?: string; snapshot?: boolean
}) {
  const [open, setOpen] = useState(false)
  const [maxHeight, setMaxHeight] = useState(240)
  const container = useRef<HTMLDivElement>(null)
  const button = useRef<HTMLButtonElement>(null)
  const skipFocus = useRef(false)
  const panelId = useId()
  const details = streamMediaInfoLines(mediaInfo)
  const show = () => {
    const top = button.current?.getBoundingClientRect().top ?? 280
    const viewportTop = container.current?.closest('.canvas-viewport')?.getBoundingClientRect().top ?? 0
    const surfaceTop = container.current?.closest('.video-surface')?.getBoundingClientRect().top ?? 0
    setMaxHeight(Math.max(40, Math.min(240, top - Math.max(viewportTop, surfaceTop + 38) - 8)))
    setOpen(true)
  }
  const closeAndFocus = () => {
    if (document.activeElement !== button.current) {
      skipFocus.current = true
      button.current?.focus()
    }
    setOpen(false)
  }
  useEffect(() => {
    if (!open) return
    const outside = (event: PointerEvent) => {
      if (event.target instanceof Node && !container.current?.contains(event.target)) setOpen(false)
    }
    const escape = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return
      event.preventDefault()
      event.stopPropagation()
      if (container.current?.contains(document.activeElement)) closeAndFocus()
      else setOpen(false)
    }
    document.addEventListener('pointerdown', outside, true)
    document.addEventListener('keydown', escape, true)
    return () => { document.removeEventListener('pointerdown', outside, true); document.removeEventListener('keydown', escape, true) }
  }, [open])

  return <div ref={container} className="quality-control"
    onPointerEnter={show}
    onPointerLeave={() => { if (!container.current?.contains(document.activeElement)) setOpen(false) }}
    onBlurCapture={event => { if (!(event.relatedTarget instanceof Node) || !container.current?.contains(event.relatedTarget)) setOpen(false) }}
    onKeyDown={event => {
      if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) return
      event.preventDefault()
      show()
      const key = event.key
      requestAnimationFrame(() => {
        const options = Array.from(container.current?.querySelectorAll<HTMLButtonElement>('[role="option"]') || [])
        if (!options.length) return
        const current = options.findIndex(option => option === document.activeElement)
        const selected = Math.max(0, levels.findIndex(level => level.qn === selectedQn))
        const index = key === 'Home' ? 0 : key === 'End' ? options.length - 1 : current < 0 ? selected : (current + (key === 'ArrowDown' ? 1 : -1) + options.length) % options.length
        options[index].focus()
      })
    }}>
    <button ref={button} className="icon-button quality-trigger" aria-label={`画质 ${roomId}`} aria-description={description}
      aria-haspopup="listbox" aria-expanded={open} aria-controls={open ? panelId : undefined}
      onFocus={() => { if (skipFocus.current) skipFocus.current = false; else show() }} onClick={show}>
      <Monitor size={16} />
    </button>
    {open && <div className="quality-popover" style={{ maxHeight }}>
      {actualLabel && <div className="quality-media-info" role="group" aria-label="实际流信息">
        <strong>{snapshot ? '上次' : '当前'} · {actualLabel}</strong>
        {details.picture && <span>{details.picture}</span>}
        {details.bitrate && <span>{details.bitrate}</span>}
      </div>}
      <div id={panelId} role="listbox" aria-label={`可用画质 ${roomId}`}>
        {levels.length ? levels.map(level => <button type="button" role="option" tabIndex={-1} aria-selected={level.qn === selectedQn}
          className="quality-option" key={level.qn} onClick={() => { onChange(level.qn); closeAndFocus() }}>
          <span>{level.label}</span>{level.qn === selectedQn && <Check size={14} />}
        </button>) : <div className="quality-empty" role="status">播放后获取画质</div>}
      </div>
    </div>}
  </div>
}
