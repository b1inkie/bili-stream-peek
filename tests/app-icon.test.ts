import { describe, expect, it } from 'vitest'
import { existsSync, readFileSync } from 'node:fs'
import { PNG } from 'pngjs'

const path = 'build/icon.ico'
describe.skipIf(!existsSync(path))('应用图标', () => {
  it('ICO 头部合法，包含 256/128/64/48/32/16 多尺寸，每项为有效 PNG', () => {
    const buffer = readFileSync(path)
    expect(buffer.readUInt16LE(0)).toBe(0)
    expect(buffer.readUInt16LE(2)).toBe(1)
    const count = buffer.readUInt16LE(4)
    expect(count).toBe(6)
    const sizes: number[] = []
    for (let index = 0; index < count; index++) {
      const offset = 6 + index * 16
      const width = buffer[offset] || 256
      sizes.push(width)
      const length = buffer.readUInt32LE(offset + 8), start = buffer.readUInt32LE(offset + 12)
      const payload = buffer.subarray(start, start + length)
      expect(payload.subarray(0, 8).toString('hex')).toBe('89504e470d0a1a0a')
      const png = PNG.sync.read(payload)
      expect(png.width).toBe(width); expect(png.height).toBe(width)
      // 四角透明、中心不透明：确认是带圆角的实心图标而不是全透明占位。
      expect(png.data[3]).toBe(0)
      const center = ((png.height >> 1) * png.width + (png.width >> 1)) * 4 + 3
      expect(png.data[center]).toBe(255)
    }
    expect(sizes).toEqual([256, 128, 64, 48, 32, 16])
  })
})
