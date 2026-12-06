export type PanelInput = 'pointer' | 'keyboard'
type FocusTarget = Pick<HTMLElement, 'dataset' | 'focus'>

/** 恢复导航位置不等于再次悬停。提示等下一次主动移入或键盘聚焦再显示。 */
export function restorePanelFocus(target: FocusTarget | null, input: PanelInput): void {
  if (!target) return
  if (target.dataset.panelTrigger !== undefined) {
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
