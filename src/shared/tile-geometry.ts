// 卡片只有 1px 外边框，标题和控件覆盖在视频上，不再额外占高度。
export const TILE_BORDER = 1
export const MIN_TILE_WIDTH = 280
export const DEFAULT_TILE_WIDTH = 400
export const EXPANDED_TILE_WIDTH = 680

export function tileSize(width: number): { width: number; height: number } {
  const inset = TILE_BORDER * 2
  return { width, height: Math.round((width - inset) * 9 / 16 + inset) }
}

export const MIN_TILE_HEIGHT = tileSize(MIN_TILE_WIDTH).height
