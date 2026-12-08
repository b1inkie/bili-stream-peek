import { useEffect, useId, useRef, useState, type ReactNode } from 'react'

/** 标题栏竖条由同一工具栏互斥控制；鼠标焦点不阻止离开关闭，键盘焦点保留可操作性。 */
export function VerticalSliderControl({ label, sliderLabel, value, min, max, step = 1, suffix, icon, pressed, open, onOpenChange, onClick, onChange }: {
  label: string; sliderLabel: string; value: number; min: number; max: number; step?: number; suffix: string; icon: ReactNode;
  pressed?: boolean; open: boolean; onOpenChange: (open: boolean) => void; onClick?: () => void; onChange: (value: number) => void
}) {
  const [sliderHeight, setSliderHeight] = useState(100)
  const container = useRef<HTMLDivElement>(null), button = useRef<HTMLButtonElement>(null), slider = useRef<HTMLInputElement>(null)
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  const focusFrame = useRef<number | undefined>(undefined)
  const adjusting = useRef(false), skipFocus = useRef(false), pointerInside = useRef(false)
  const input = useRef<'pointer' | 'keyboard'>('keyboard')
  const id = useId()
  const cancel = () => { clearTimeout(timer.current); timer.current = undefined }
  const cancelFocus = () => { if (focusFrame.current !== undefined) cancelAnimationFrame(focusFrame.current); focusFrame.current = undefined }
  const show = () => {
    cancel()
    const bottom = container.current?.closest('.comment-panel')?.getBoundingClientRect().bottom
    const triggerBottom = button.current?.getBoundingClientRect().bottom
    setSliderHeight(bottom !== undefined && triggerBottom !== undefined ? Math.max(24, Math.min(100, bottom - triggerBottom - 80)) : 100)
    onOpenChange(true)
  }
  const close = (restore = false) => {
    cancel(); cancelFocus(); adjusting.current = false; onOpenChange(false)
    if (restore && document.activeElement !== button.current) { skipFocus.current = true; button.current?.focus({ preventScroll: true }) }
  }
  const heldByKeyboard = () => input.current === 'keyboard' && !!container.current?.contains(document.activeElement)
  const scheduleClose = () => {
    cancel()
    if (!adjusting.current && !pointerInside.current && !heldByKeyboard()) timer.current = setTimeout(() => {
      if (!adjusting.current && !pointerInside.current && !heldByKeyboard()) close()
    }, 150)
  }
  useEffect(() => () => { cancel(); cancelFocus() }, [])
  useEffect(() => {
    if (!open) { cancel(); cancelFocus(); adjusting.current = false; return }
    const outside = (event: PointerEvent) => { if (event.target instanceof Node && !container.current?.contains(event.target)) close() }
    const release = (event: PointerEvent) => {
      if (!adjusting.current) return
      adjusting.current = false
      pointerInside.current = !!container.current?.contains(document.elementFromPoint(event.clientX, event.clientY))
      scheduleClose()
    }
    const dismiss = () => close()
    const visibility = () => { if (document.hidden) close() }
    document.addEventListener('pointerdown', outside, true)
    document.addEventListener('pointerup', release, true)
    document.addEventListener('pointercancel', dismiss, true)
    document.addEventListener('visibilitychange', visibility)
    window.addEventListener('blur', dismiss)
    return () => {
      document.removeEventListener('pointerdown', outside, true)
      document.removeEventListener('pointerup', release, true)
      document.removeEventListener('pointercancel', dismiss, true)
      document.removeEventListener('visibilitychange', visibility)
      window.removeEventListener('blur', dismiss)
    }
  }, [open])
  return <div ref={container} className="vertical-slider-control" onPointerEnter={() => { pointerInside.current = true; show() }}
    onPointerLeave={() => { pointerInside.current = false; scheduleClose() }}
    onPointerDownCapture={() => { input.current = 'pointer' }} onKeyDownCapture={() => { input.current = 'keyboard'; cancel() }}
    onFocusCapture={() => { if (skipFocus.current) skipFocus.current = false; else if (input.current === 'keyboard') show() }}
    onBlurCapture={event => { if (!(event.relatedTarget instanceof Node) || !container.current?.contains(event.relatedTarget)) close() }}
    onKeyDown={event => {
      if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); close(true) }
      else if (event.target === button.current && ['ArrowDown', 'ArrowUp'].includes(event.key)) {
        event.preventDefault(); event.stopPropagation(); show(); cancelFocus()
        focusFrame.current = requestAnimationFrame(() => { focusFrame.current = undefined; slider.current?.focus({ preventScroll: true }) })
      }
    }}>
    <button ref={button} type="button" className={`icon-button ${pressed ? 'is-active' : ''}`} aria-label={label} aria-pressed={pressed} aria-expanded={open} aria-controls={open ? id : undefined}
      onClick={() => { show(); onClick?.() }}>{icon}</button>
    {open && <div id={id} className="vertical-slider-popover" role="group" aria-label={sliderLabel}>
      <span>{sliderLabel}</span>
      <input ref={slider} className="volume-slider" style={{ height: sliderHeight }} type="range" min={min} max={max} step={step} value={value} aria-label={sliderLabel} aria-orientation="vertical" aria-valuetext={`${value}${suffix}`}
        onPointerDown={() => { adjusting.current = true }} onPointerUp={() => { adjusting.current = false; scheduleClose() }} onPointerCancel={() => close(true)}
        onLostPointerCapture={() => { adjusting.current = false; scheduleClose() }}
        onKeyDown={event => { if (event.key !== 'Escape') event.stopPropagation() }} onChange={event => onChange(Number(event.target.value))} />
      <output aria-hidden="true">{value}{suffix}</output>
    </div>}
  </div>
}
