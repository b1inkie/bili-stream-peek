import { describe, expect, it } from 'vitest'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { WindowStateStore, visibleWindowBounds } from '../src/main/window-state'

describe('主窗口几何持久化', () => {
  it('重开保留正常尺寸/位置与最大化状态，文件损坏时不覆盖', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'peek-window-state-'))
    try {
      const file = join(directory, 'window-state.json'), store = new WindowStateStore(file)
      expect(await store.load()).toBeUndefined()
      const state = { version: 1 as const, bounds: { x: -1200, y: 50, width: 1100, height: 720 }, maximized: true }
      await store.save(state); await store.flush()
      expect(await new WindowStateStore(file).load()).toEqual(state)
      await writeFile(file, 'broken')
      const corrupt = new WindowStateStore(file)
      expect(await corrupt.load()).toBeUndefined()
      await corrupt.save(state); await corrupt.flush()
      expect(await readFile(file, 'utf8')).toBe('broken')
    } finally { await rm(directory, { recursive: true }) }
  })
  it('显示器移除后不把窗口藏在屏幕外，负坐标显示器仍能正确恢复', () => {
    const primary = { x: 0, y: 0, width: 1920, height: 1040 }, left = { ...primary, x: -1920 }
    const bounds = { x: -1500, y: 20, width: 1380, height: 900 }
    expect(visibleWindowBounds(bounds, [primary, left])).toEqual(bounds)
    expect(visibleWindowBounds(bounds, [primary])).toEqual({ width: 1380, height: 900 })
    expect(visibleWindowBounds({ ...bounds, x: 100, y: -1000 }, [primary])).toEqual({ width: 1380, height: 900 })
  })
})
