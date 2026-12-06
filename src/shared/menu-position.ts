export interface MenuRect { left: number; top: number; right: number; bottom: number; width: number; height: number }
export interface MenuViewport { width: number; height: number }

export function roomMenuPosition(x: number, y: number, viewport: MenuViewport, width: number, height: number): { x: number; y: number } {
  return { x: Math.max(8, Math.min(x, viewport.width - width - 8)), y: Math.max(8, Math.min(y, viewport.height - height - 8)) }
}

/** 提示避开整个菜单，而非只避开某一行；仅左右放置，不盖住任何选项。 */
export function roomMenuHintPosition(menu: MenuRect, row: MenuRect, viewport: MenuViewport): { x: number; y: number; width: number } | null {
  const right = viewport.width - menu.right - 18
  const left = menu.left - 18
  const onRight = right >= 190 || right >= left
  const width = Math.min(260, onRight ? right : left)
  if (width < 120) return null
  return { x: onRight ? menu.right + 10 : menu.left - width - 10, y: Math.max(8, Math.min(row.top, viewport.height - 120)), width }
}
