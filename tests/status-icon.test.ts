import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { sidebarStatus, sidebarStatusLabel, type SidebarStatus } from '../src/shared/live-status'
import { RoomStatusIcon } from '../src/renderer/src/SidebarRoomList'

const markup = (status: SidebarStatus) => renderToStaticMarkup(createElement(RoomStatusIcon, { status }))

describe('已选定的 Peek 状态图标', () => {
  it('播放中的外部预览使用16px ScanEye，标明Peek而非用户已进入房间', () => {
    const html = markup('playing')
    expect(html).toContain('sidebar-live-status playing')
    expect(html).toContain('role="img"')
    expect(html).toContain('aria-label="Peek · 外部预览"')
    expect(html).toContain('lucide-scan-eye')
    expect(html).toContain('width="16"')
    expect(html).toContain('height="16"')
    expect(html).toContain('stroke-width="1.8"')
    expect(html).not.toMatch(/lucide-radio|lucide-user-round-check|已进入房间/)
  })
  it('未开播红叉、已开播蓝点与未知状态保持原来的图形语义', () => {
    expect(markup('offline')).toContain('lucide-x')
    expect(markup('offline')).toContain('aria-label="未开播"')
    expect(markup('live')).toContain('live-blue-dot')
    expect(markup('live')).toContain('aria-label="已开播，未播放"')
    expect(markup('unknown')).toContain('lucide-circle-dashed')
    expect(markup('unknown')).toContain('aria-label="开播状态待查询"')
    for (const status of ['offline', 'live', 'unknown'] as const) expect(markup(status)).not.toContain('lucide-scan-eye')
  })
  it('Peek保持淡紫主题，账号观看为绿、暂停陪伴为琥珀；加载错误保留中性在场状态', () => {
    const css = readFileSync(resolve('src/renderer/src/styles.css'), 'utf8')
    expect(css).toMatch(/--status-peek:\s*#b4a1f2;/i)
    expect(css).toMatch(/\.sidebar-live-status\.playing,\s*\.room-details \.room-status-value\.playing\s*\{\s*color:\s*var\(--status-peek\);\s*\}/)
    expect(Object.keys(sidebarStatusLabel).sort()).toEqual(['entered', 'entered-paused', 'entered-playing', 'live', 'offline', 'playing', 'unknown'])
    expect(css).toMatch(/--status-watching:\s*#7cdaa5;/i)
    expect(css).toMatch(/--status-accompanying:\s*#e5be78;/i)
    for (const [status, token] of [['entered', 'entered'], ['entered-playing', 'watching'], ['entered-paused', 'accompanying']]) {
      expect(css).toMatch(new RegExp(`\\.sidebar-live-status\\.${status},\\s*\\.room-details \\.room-status-value\\.${status}\\s*\\{\\s*color:\\s*var\\(--status-${token}\\);\\s*\\}`))
    }
    expect(sidebarStatus('live', 'playing', false)).toBe('playing')
    expect(sidebarStatus('live', 'playing', true)).toBe('live')
    expect(sidebarStatus('offline', 'paused', true)).toBe('offline')
  })
  it('只有账号已进房才显示小人，播放用右下角三角，暂停用双竖线而非勾', () => {
    const watching = markup('entered-playing'), paused = markup('entered-paused')
    expect(watching).toContain('aria-label="已进入直播间 · 正在观看"')
    expect(watching).toContain('presence-play')
    expect(watching).not.toContain('presence-pause')
    expect(paused).toContain('aria-label="已进入直播间 · 已暂停，陪伴中"')
    expect(paused).toContain('presence-pause')
    expect(paused).not.toContain('presence-play')
    for (const html of [watching, paused, markup('entered')]) {
      expect(html).toContain('room-presence-icon')
      expect(html).toContain('cx="10" cy="8" r="5"')
      expect(html).toContain('width="16"')
      expect(html).not.toMatch(/lucide-scan-eye|user-round-check/)
    }
    expect(markup('entered')).toContain('presence-idle')
    expect(sidebarStatus('live', 'playing', false, 'entering')).toBe('playing')
    expect(sidebarStatus('live', 'playing', false, 'entered')).toBe('entered-playing')
    expect(sidebarStatus('live', 'paused', true, 'entered')).toBe('entered-paused')
    expect(sidebarStatus('live', 'playing', true, 'entered')).toBe('entered-paused') // 暂停意图优先于晚到的playing事件。
    for (const phase of ['loading', 'error', undefined] as const) {
      expect(sidebarStatus('live', phase, false, 'entered')).toBe('entered')
      expect(sidebarStatus('live', phase, true, 'entered')).toBe('entered-paused')
    }
    expect(sidebarStatus('live', 'playing', false, undefined)).toBe('playing')
    expect(sidebarStatus('live', 'paused', true, undefined)).toBe('live')
  })
})
