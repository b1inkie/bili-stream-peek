import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { dirname } from 'node:path'
import { z } from 'zod'

export const windowStateSchema = z.object({
  version: z.literal(1), bounds: z.object({
    x: z.number().int().min(-100000).max(100000), y: z.number().int().min(-100000).max(100000),
    width: z.number().int().min(900).max(16000), height: z.number().int().min(620).max(16000)
  }), maximized: z.boolean()
})
export type WindowState = z.infer<typeof windowStateSchema>
export function visibleWindowBounds(bounds: WindowState['bounds'], workAreas: WindowState['bounds'][]): Partial<WindowState['bounds']> {
  // 显示器移除/缩放改变后不能把整个窗口恢复到屏幕外；至少留出一块可拖动的标题栏。
  const visible = workAreas.some(area => Math.min(bounds.x + bounds.width, area.x + area.width) - Math.max(bounds.x, area.x) >= 120 && bounds.y >= area.y && bounds.y + 40 <= area.y + area.height)
  return visible ? bounds : { width: bounds.width, height: bounds.height }
}
export class WindowStateStore {
  private queue: Promise<void> = Promise.resolve()
  private writable = true
  constructor(private file: string) {}
  async load(): Promise<WindowState | undefined> {
    try { return windowStateSchema.parse(JSON.parse(await readFile(this.file, 'utf8'))) }
    catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return undefined
      this.writable = false
      return undefined // 原文件保留，不用默认几何覆盖损坏文件。
    }
  }
  save(input: WindowState): Promise<void> {
    if (!this.writable) return Promise.resolve()
    const state = windowStateSchema.parse(input)
    const operation = this.queue.catch(() => {}).then(async () => {
      const temporary = `${this.file}.tmp`
      try {
        await mkdir(dirname(this.file), { recursive: true })
        await writeFile(temporary, JSON.stringify(state), 'utf8'); await rename(temporary, this.file)
      } finally { await rm(temporary, { force: true }).catch(() => {}) }
    })
    this.queue = operation
    return operation
  }
  async flush(): Promise<void> { await this.queue }
}
