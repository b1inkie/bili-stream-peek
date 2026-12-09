#!/usr/bin/env node
// 生成应用图标：与标题栏 brand-mark 一致（淡紫 accent 的 MonitorPlay 图形 + accent-soft 圆角底），输出多尺寸 ICO。
import { mkdir, writeFile } from 'node:fs/promises'
import { dirname, resolve } from 'node:path'
import { PNG } from 'pngjs'

const TILE = [41, 36, 63, 255]        // --accent-soft #29243f
const GLYPH = [172, 160, 255, 255]    // --accent #aca0ff
const SIZES = [256, 128, 64, 48, 32, 16]
const SS = 4

function roundRect(cx, cy, width, height, radius) {
  return (x, y) => {
    const dx = Math.abs(x - cx) - (width / 2 - radius), dy = Math.abs(y - cy) - (height / 2 - radius)
    return dx <= 0 && dy <= 0 ? true : Math.hypot(Math.max(dx, 0), Math.max(dy, 0)) <= radius
  }
}
const circle = (cx, cy, r) => (x, y) => (x - cx) ** 2 + (y - cy) ** 2 <= r * r
function seg(ax, ay, bx, by, weight) {
  const dx = bx - ax, dy = by - ay, length = dx * dx + dy * dy
  return (x, y) => {
    const t = Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / length))
    return Math.hypot(x - (ax + t * dx), y - (ay + t * dy)) <= weight
  }
}
function strokeRect(cx, cy, width, height, radius, weight) {
  const outer = roundRect(cx, cy, width, height, radius)
  const inner = roundRect(cx, cy, width - weight * 2, height - weight * 2, Math.max(0.01, radius - weight))
  return (x, y) => outer(x, y) && !inner(x, y)
}
function triangle(a, b, c) {
  const sign = (px, py, qx, qy, rx, ry) => (px - rx) * (qy - ry) - (qx - rx) * (py - ry)
  return (x, y) => {
    const d1 = sign(x, y, a[0], a[1], b[0], b[1]), d2 = sign(x, y, b[0], b[1], c[0], c[1]), d3 = sign(x, y, c[0], c[1], a[0], a[1])
    return !((d1 < 0 || d2 < 0 || d3 < 0) && (d1 > 0 || d2 > 0 || d3 > 0))
  }
}
// 24×24 设计坐标 → 归一化
const unit = (value) => value / 24
const weight = unit(2)
const GLYPHS = [
  strokeRect(unit(12), unit(10), unit(20), unit(14), unit(2), weight), // 显示器外框
  triangle([unit(10.1), unit(7.4)], [unit(15.1), unit(10)], [unit(10.1), unit(12.6)]),
  seg(unit(12), unit(17), unit(12), unit(21), weight / 2),             // 支架
  seg(unit(8), unit(21), unit(16), unit(21), weight / 2)               // 底座
]
const TILE_SHAPE = roundRect(0.5, 0.5, 0.93, 0.93, 0.245)

function paint(x, y) {
  if (!TILE_SHAPE(x, y)) return null
  for (const glyph of GLYPHS) if (glyph(x, y)) return GLYPH
  return TILE
}

function render(size) {
  const png = new PNG({ width: size, height: size })
  const samples = SS * SS
  for (let py = 0; py < size; py++) for (let px = 0; px < size; px++) {
    let r = 0, g = 0, b = 0, hits = 0
    for (let sy = 0; sy < SS; sy++) for (let sx = 0; sx < SS; sx++) {
      const color = paint((px + (sx + 0.5) / SS) / size, (py + (sy + 0.5) / SS) / size)
      if (!color) continue
      r += color[0]; g += color[1]; b += color[2]; hits++
    }
    const offset = (py * size + px) * 4
    if (!hits) { png.data.writeUInt32BE(0, offset); continue }
    png.data[offset] = Math.round(r / hits); png.data[offset + 1] = Math.round(g / hits); png.data[offset + 2] = Math.round(b / hits)
    png.data[offset + 3] = Math.round((hits / samples) * 255)
  }
  return PNG.sync.write(png)
}

function buildICO(images) {
  const header = Buffer.alloc(6)
  header.writeUInt16LE(1, 2); header.writeUInt16LE(images.length, 4)
  const entries = [], payloads = []
  let offset = 6 + images.length * 16
  for (const { size, data } of images) {
    const entry = Buffer.alloc(16)
    entry[0] = size >= 256 ? 0 : size; entry[1] = size >= 256 ? 0 : size
    entry.writeUInt16LE(1, 4); entry.writeUInt16LE(32, 6)
    entry.writeUInt32LE(data.length, 8); entry.writeUInt32LE(offset, 12)
    offset += data.length
    entries.push(entry); payloads.push(data)
  }
  return Buffer.concat([header, ...entries, ...payloads])
}

const target = resolve('build/icon.ico')
await mkdir(dirname(target), { recursive: true })
const images = SIZES.map(size => ({ size, data: render(size) }))
await writeFile(target, buildICO(images))
await writeFile('_ai_work/icon-preview.png', images[0].data)
process.stdout.write(`已生成 ${target}（${SIZES.join('/')}px）\n`)
