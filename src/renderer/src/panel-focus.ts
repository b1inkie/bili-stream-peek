export type PanelInput = 'pointer' | 'keyboard'
type FocusTarget = Pick<HTMLElement, 'dataset' | 'focus'>

/** 恢复导航位置不等于再次悬停。提示等下一次主动移入或键盘聚焦再显示。 */
export function restorePanelFocus(target: FocusTarget | null, input: PanelInput): void {
  if (!target) return
  if (target.dataset.panelTrigger !== undefined || target.dataset.focusManaged !== undefined) {
    target.dataset.suppressHint = 'true'
    if (input === 'pointer') target.dataset.focusReturn = 'pointer'
    else delete target.dataset.focusReturn
  }
  target.focus({ preventScroll: true })
}

export function clearReturnedPanelFocus(target: Pick<HTMLElement, 'dataset'>): void {
  delete target.dataset.suppressHint
  delete target.dataset.focusReturn
}

interface ButtonFocusEvent {
  target: EventTarget | null
  currentTarget: HTMLElement
}
function titlebarButton(event: ButtonFocusEvent): HTMLElement | null {
  const target = event.target as { closest?: (selector: string) => HTMLElement | null } | null
  const button = target?.closest?.('button')
  return button && event.currentTarget.contains(button) ? button : null
}
export function recordButtonInput(button: HTMLElement | null, input: PanelInput): void {
  if (!button) return
  button.dataset.focusManaged = ''
  button.dataset.panelInput = input
  if (input === 'pointer') button.dataset.focusReturn = 'pointer'
  else clearReturnedPanelFocus(button)
}

/** 顶栏委托统一记录输入来源，涵盖普通按钮、窗口控制和新增的菜单触发器。 */
export const titlebarFocusEvents = {
  onPointerDownCapture(event: ButtonFocusEvent) { recordButtonInput(titlebarButton(event), 'pointer') },
  onClickCapture(event: ButtonFocusEvent & { detail: number }) { recordButtonInput(titlebarButton(event), event.detail === 0 ? 'keyboard' : 'pointer') },
  onKeyDownCapture(event: ButtonFocusEvent) { recordButtonInput(titlebarButton(event), 'keyboard') },
  onPointerMoveCapture(event: ButtonFocusEvent) {
    const button = titlebarButton(event)
    if (button) delete button.dataset.suppressHint
  },
  onBlurCapture(event: ButtonFocusEvent) {
    const button = titlebarButton(event)
    if (button) clearReturnedPanelFocus(button)
  }
}
