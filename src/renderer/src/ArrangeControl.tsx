import { useEffect, useId, useRef, useState } from 'react'
import { Check, Grid2X2 } from 'lucide-react'
import { arrangementOptions, type ArrangementGap } from '../../shared/arrangement'
import { recordButtonInput, restorePanelFocus } from './panel-focus'

/** 聚焦/悬停展开选项；点击按钮应用当前预设，选择条目应用对应预设。 */
export function ArrangeControl({ gap, disabled, onArrange }: { gap: ArrangementGap; disabled: boolean; onArrange: (gap: ArrangementGap) => void }) {
  const [open, setOpen] = useState(false)
  const container = useRef<HTMLDivElement>(null)
  const trigger = useRef<HTMLButtonElement>(null)
  const skipFocus = useRef(false)
  const menuId = useId()
  const show = () => { if (!disabled) setOpen(true) }
  const close = (restore: boolean) => {
    if (restore && document.activeElement !== trigger.current) {
      if (trigger.current) trigger.current.dataset.focusManaged = ''
      skipFocus.current = true
      restorePanelFocus(trigger.current, trigger.current?.dataset.panelInput === 'pointer' ? 'pointer' : 'keyboard')
    }
    setOpen(false)
  }
  useEffect(() => { if (disabled) setOpen(false) }, [disabled])
  useEffect(() => {
    if (!open) return
    const outside = (event: PointerEvent) => { if (event.target instanceof Node && !container.current?.contains(event.target)) close(false) }
    const escape = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return
      recordButtonInput(trigger.current, 'keyboard')
      event.preventDefault(); event.stopPropagation()
      close(!!container.current?.contains(document.activeElement))
    }
    const blur = () => close(false)
    document.addEventListener('pointerdown', outside, true)
    document.addEventListener('keydown', escape, true)
    window.addEventListener('blur', blur)
    return () => {
      document.removeEventListener('pointerdown', outside, true)
      document.removeEventListener('keydown', escape, true)
      window.removeEventListener('blur', blur)
    }
  }, [open])

  return <div ref={container} className="arrange-control" onPointerEnter={show}
    onPointerDownCapture={() => recordButtonInput(trigger.current, 'pointer')}
    onClickCapture={event => recordButtonInput(trigger.current, event.detail === 0 ? 'keyboard' : 'pointer')}
    onPointerLeave={() => { if (!container.current?.contains(document.activeElement)) close(false) }}
    onBlurCapture={event => { if (!(event.relatedTarget instanceof Node) || !container.current?.contains(event.relatedTarget)) close(false) }}
    onKeyDown={event => {
      recordButtonInput(trigger.current, 'keyboard')
      if (event.key === 'Tab' && open) { event.preventDefault(); close(true); return }
      if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key) || disabled) return
      event.preventDefault(); show()
      const key = event.key
      requestAnimationFrame(() => {
        const items = Array.from(container.current?.querySelectorAll<HTMLButtonElement>('[role="menuitemradio"]') || [])
        if (!items.length) return
        const current = items.findIndex(item => item === document.activeElement)
        const selected = Math.max(0, arrangementOptions.findIndex(option => option.gap === gap))
        const index = key === 'Home' ? 0 : key === 'End' ? items.length - 1 : current < 0 ? selected : (current + (key === 'ArrowDown' ? 1 : -1) + items.length) % items.length
        items[index].focus({ preventScroll: true })
      })
    }}>
    <button ref={trigger} type="button" className="icon-button" aria-label="自动排列" aria-haspopup="menu" aria-expanded={open && !disabled}
      aria-controls={open && !disabled ? menuId : undefined} disabled={disabled} onPointerEnter={show}
      onFocus={() => { if (skipFocus.current) skipFocus.current = false; else show() }} onClick={() => { if (disabled) return; onArrange(gap); close(true) }}><Grid2X2 size={15} /></button>
    {open && !disabled && <div className="arrange-popover"><div className="arrange-menu-title">自动排列</div><div id={menuId} className="arrange-menu" role="menu" aria-label="排列方式">
      {arrangementOptions.map(option => <button key={option.gap} type="button" role="menuitemradio" aria-checked={gap === option.gap}
        tabIndex={-1} className="arrange-option" onClick={() => { onArrange(option.gap); close(true) }}>
        <span>{option.label}</span><span className="arrange-gap" aria-hidden="true">{option.gap}px</span><span className="arrange-check">{gap === option.gap && <Check size={14} />}</span>
      </button>)}
    </div></div>}
  </div>
}
