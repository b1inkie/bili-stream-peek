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
  it('Peek统一使用淡紫主题令牌，状态机不新增房内状态也不把暂停当作预览', () => {
    const css = readFileSync(resolve('src/renderer/src/styles.css'), 'utf8')
    expect(css).toMatch(/--status-peek:\s*#b4a1f2;/i)
    expect(css).toMatch(/\.sidebar-live-status\.playing,\s*\.room-details \.room-status-value\.playing\s*\{\s*color:\s*var\(--status-peek\);\s*\}/)
    expect(Object.keys(sidebarStatusLabel).sort()).toEqual(['live', 'offline', 'playing', 'unknown'])
    expect(sidebarStatus('live', 'playing', false)).toBe('playing')
    expect(sidebarStatus('live', 'playing', true)).toBe('live')
    expect(sidebarStatus('offline', 'paused', true)).toBe('offline')
  })
})
