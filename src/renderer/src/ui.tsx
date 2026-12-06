import * as Dialog from '@radix-ui/react-dialog'
import * as Select from '@radix-ui/react-select'
import * as Tooltip from '@radix-ui/react-tooltip'
import { Check, ChevronDown, X } from 'lucide-react'
import { useEffect, useRef, useState, type ButtonHTMLAttributes, type ReactNode } from 'react'
import { clearReturnedPanelFocus, restorePanelFocus, type PanelInput } from './panel-focus'

export function Button({ variant = 'default', className = '', ...props }: ButtonHTMLAttributes<HTMLButtonElement> & { variant?: 'default' | 'primary' | 'danger' | 'ghost' }) {
  return <button className={`button button-${variant} ${className}`} {...props} />
}

export function ToggleSwitch({ checked, onCheckedChange, label }: { checked: boolean; onCheckedChange: (checked: boolean) => void; label: string }) {
  return <button type="button" role="switch" aria-label={label} aria-checked={checked} className="toggle-switch" onClick={() => onCheckedChange(!checked)}><span className="toggle-thumb" /></button>
}
export function Hint({ label, children, side = 'top', className = '', disabled = false, delayDuration }: { label: ReactNode; children: ReactNode; side?: 'top' | 'right' | 'bottom' | 'left'; className?: string; disabled?: boolean; delayDuration?: number }) {
  const [open, setOpen] = useState(false)
  const trigger = useRef<HTMLButtonElement | null>(null)
  const changeOpen = (next: boolean) => {
    if (next && (disabled || trigger.current?.dataset.suppressHint === 'true')) return
    setOpen(next)
  }
  useEffect(() => { if (disabled) setOpen(false) }, [disabled])
  return <Tooltip.Root open={!disabled && open} onOpenChange={changeOpen} delayDuration={delayDuration} disableHoverableContent><Tooltip.Trigger ref={trigger} asChild>{children}</Tooltip.Trigger><Tooltip.Portal><Tooltip.Content className={`tooltip ${className}`} side={side} sideOffset={10} collisionPadding={16}>{label}<Tooltip.Arrow className="tooltip-arrow" /></Tooltip.Content></Tooltip.Portal></Tooltip.Root>
}
export const HintProvider = Tooltip.Provider
export function IconButton({ label, hint = label, children, className = '', hintSide = 'top', hintDelayDuration, hintClassName, ...props }: ButtonHTMLAttributes<HTMLButtonElement> & { label: string; hint?: ReactNode; hintSide?: 'top' | 'right' | 'bottom' | 'left'; hintDelayDuration?: number; hintClassName?: string }) {
  return <Hint label={hint} side={hintSide} delayDuration={hintDelayDuration} className={hintClassName}><button aria-label={label} className={`icon-button ${className}`} {...props}>{children}</button></Hint>
}

export function ActivityPanelButton({ label, open, children, onClick, ...props }: ButtonHTMLAttributes<HTMLButtonElement> & { label: string; open: boolean }) {
  return <Hint label={label} side="right" disabled={open}><button {...props} type="button" className={`activity-button ${open ? 'is-active' : ''}`} aria-label={label} aria-expanded={open} aria-haspopup="dialog" data-panel-trigger=""
    onPointerMove={event => { delete event.currentTarget.dataset.suppressHint }}
    onBlur={event => clearReturnedPanelFocus(event.currentTarget)}
    onKeyDown={event => { delete event.currentTarget.dataset.focusReturn }}
    onClick={event => { event.currentTarget.dataset.panelInput = event.detail === 0 ? 'keyboard' : 'pointer'; onClick?.(event) }}>{children}</button></Hint>
}
export function ThemedSelect({ value, onChange, label, options, displayValue, title, disabled = false, contentClassName = '' }: { value: string; onChange: (value: string) => void; label: string; options: { value: string; label: string }[]; displayValue?: string; title?: string; disabled?: boolean; contentClassName?: string }) {
  return <Select.Root value={value} onValueChange={onChange} disabled={disabled}>
    <Select.Trigger className="select-trigger" aria-label={label} title={title}><Select.Value placeholder={displayValue}>{displayValue}</Select.Value><Select.Icon><ChevronDown size={14} /></Select.Icon></Select.Trigger>
    <Select.Portal><Select.Content className={`select-content ${contentClassName}`} position="popper" sideOffset={6} collisionPadding={12}>
      <Select.Viewport className="select-viewport">{options.map(option => <Select.Item className="select-option" value={option.value} key={option.value}><Select.ItemText>{option.label}</Select.ItemText><Select.ItemIndicator className="select-check"><Check size={14} /></Select.ItemIndicator></Select.Item>)}</Select.Viewport>
    </Select.Content></Select.Portal>
  </Select.Root>
}
export function Modal({ open, onOpenChange, title, description, children, panel = false, restoreFocusSelector, onEscapeKeyDown, className = '' }: { open: boolean; onOpenChange: (open: boolean) => void; title: string; description?: string; children: ReactNode; panel?: boolean; restoreFocusSelector?: string; onEscapeKeyDown?: (event: KeyboardEvent) => void; className?: string }) {
  const opener = useRef<HTMLElement | null>(null)
  const openerInput = useRef<PanelInput>('keyboard')
  return <Dialog.Root open={open} onOpenChange={onOpenChange}><Dialog.Portal>
    <Dialog.Overlay className="modal-overlay" />
    <Dialog.Content className={`${panel ? 'modal-content secondary-panel' : 'modal-content'} ${className}`.trim()} {...(!description ? { 'aria-describedby': undefined } : {})} onEscapeKeyDown={onEscapeKeyDown} onOpenAutoFocus={() => {
      opener.current = document.activeElement as HTMLElement | null
      openerInput.current = opener.current?.dataset.panelInput === 'pointer' ? 'pointer' : 'keyboard'
    }} onCloseAutoFocus={event => {
      event.preventDefault()
      queueMicrotask(() => {
        const target = opener.current?.isConnected ? opener.current : document.querySelector<HTMLButtonElement>(restoreFocusSelector || (panel ? '[data-settings-trigger]' : '[data-add-trigger]'))
        restorePanelFocus(target, openerInput.current)
      })
    }}>
      <div className="modal-heading"><div><Dialog.Title>{title}</Dialog.Title>{description && <Dialog.Description>{description}</Dialog.Description>}</div><Dialog.Close asChild><button className="icon-button" aria-label="关闭面板"><X size={19} /></button></Dialog.Close></div>
      {children}
    </Dialog.Content>
  </Dialog.Portal></Dialog.Root>
}
