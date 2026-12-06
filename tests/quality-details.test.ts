import { describe, expect, it, vi } from 'vitest'
import type { ReactElement } from 'react'

vi.mock('react', async importOriginal => ({
  ...await importOriginal<typeof import('react')>(),
  useState: (value: unknown) => [typeof value === 'boolean' ? true : value, vi.fn()],
  useEffect: vi.fn(),
  useRef: (current: unknown) => ({ current }),
  useId: () => 'quality-details-test'
}))
import { QualityControl } from '../src/renderer/src/QualityControl'

type Element = ReactElement<any>
function descendants(element: Element): Element[] {
  return [element, ...[element.props.children].flat(Infinity).filter(child => child && typeof child === 'object').flatMap(child => descendants(child))]
}
function text(element: Element): string {
  return [element.props.children].flat(Infinity).map(child => child == null || typeof child === 'boolean' ? '' : typeof child === 'object' ? text(child) : String(child)).join('')
}
const props = { roomId: '6', levels: [{ qn: 150, label: '高清' }, { qn: 10000, label: '原画' }], selectedQn: 10000, description: '实际画质：原画', onChange: vi.fn() }

describe('画质浮层媒体信息', () => {
  it('当前流信息独立展示，不伪装成其他未播放档位的参数，也不增加选项', () => {
    const elements = descendants(QualityControl({ ...props, actualLabel: '原画', mediaInfo: { width: 1920, height: 1080, fps: 60, videoKbps: 6000 } }) as Element)
    const info = elements.find(element => element.props.className === 'quality-media-info')!
    expect(text(info)).toBe('当前 · 原画1920×1080 · 60 FPS视频约 6 Mbps')
    expect(info.props.role).toBe('group')
    const options = elements.filter(element => element.props.role === 'option')
    expect(options.map(text)).toEqual(['高清', '原画'])
    expect(options.map(element => element.props['aria-selected'])).toEqual([false, true])
    expect(elements.find(element => element.props.role === 'listbox')!.props.children).not.toContain(info)
    expect(props.onChange).not.toHaveBeenCalled()
  })
  it('暂停或失败使用上次实际档位，不将待选档位和旧数据混用', () => {
    const elements = descendants(QualityControl({ ...props, selectedQn: 150, actualLabel: '原画', snapshot: true, mediaInfo: { width: 1920, height: 1080, videoKbps: 6000 } }) as Element)
    expect(text(elements.find(element => element.props.className === 'quality-media-info')!)).toBe('上次 · 原画1920×1080视频约 6 Mbps')
    expect(elements.filter(element => element.props.role === 'option').map(element => element.props['aria-selected'])).toEqual([true, false])
  })
  it('没有真实媒体数据时不填写假码率，未播放房间仍只显示获取提示', () => {
    const unavailable = descendants(QualityControl({ ...props, levels: [], selectedQn: undefined }) as Element)
    expect(unavailable.some(element => element.props.className === 'quality-media-info')).toBe(false)
    expect(text(unavailable.find(element => element.props.role === 'status')!)).toBe('播放后获取画质')
    const noMetrics = descendants(QualityControl({ ...props, actualLabel: '原画' }) as Element)
    expect(text(noMetrics.find(element => element.props.className === 'quality-media-info')!)).toBe('当前 · 原画')
    const dimensionsOnly = descendants(QualityControl({ ...props, actualLabel: '原画', mediaInfo: { width: 1280, height: 720 } }) as Element)
    expect(text(dimensionsOnly.find(element => element.props.className === 'quality-media-info')!)).toBe('当前 · 原画1280×720')
  })
})
