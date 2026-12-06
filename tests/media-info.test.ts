import { describe, expect, it } from 'vitest'
import { mergeStreamMediaInfo, readStreamMediaInfo, streamMediaInfoLines } from '../src/shared/media-info'

describe('当前流媒体信息', () => {
  it('从真实 FLV 元数据读取宽高、帧率与 kbps 视频码率', () => {
    const info = readStreamMediaInfo({ width: 1920, height: 1080, framerate: 60, videodatarate: 6000, audiodatarate: 128 }, 'metadata')
    expect(info).toEqual({ width: 1920, height: 1080, fps: 60, videoKbps: 6000 })
    expect(streamMediaInfoLines(info)).toEqual({ picture: '1920×1080 · 60 FPS', bitrate: '视频约 6 Mbps' })
  })
  it('媒体解析事件使用视频尺寸与码率，但不用播放器回退的默认 fps', () => {
    expect(readStreamMediaInfo({ width: 1280, height: 720, fps: 23.976, videoDataRate: 2500 }, 'media-info')).toEqual({ width: 1280, height: 720, videoKbps: 2500 })
    expect(readStreamMediaInfo({ width: 1280, height: 720, fps: 23.976, metadata: { framerate: 59.94, videodatarate: 2500 } }, 'media-info')).toEqual({ width: 1280, height: 720, fps: 59.94, videoKbps: 2500 })
  })
  it('无效值和缺失数据不虚报，音频码率不当成视频码率', () => {
    for (const value of [undefined, null, [], 'unknown', 0, { width: -1920, height: Infinity, framerate: NaN, videodatarate: 0 }, { width: 1920, audiodatarate: 128 }, { width: '1920', height: '1080', framerate: '60', videodatarate: '6000' }, { width: 1280.5, height: 720 }, { hasVideo: false, width: 1920, height: 1080, videodatarate: 6000 }]) {
      expect(readStreamMediaInfo(value, 'metadata')).toEqual({})
    }
    expect(streamMediaInfoLines()).toEqual({})
    expect(streamMediaInfoLines({ videoKbps: NaN, fps: -1 })).toEqual({})
    expect(streamMediaInfoLines(readStreamMediaInfo({ width: 1280, height: 720 }, 'metadata'))).toEqual({ picture: '1280×720' })
  })
  it('Mbps 采用十进制位速率，低码率用 kbps，保留有效小数', () => {
    expect(streamMediaInfoLines({ videoKbps: 1250, fps: 59.94 })).toEqual({ picture: '59.94 FPS', bitrate: '视频约 1.25 Mbps' })
    expect(streamMediaInfoLines({ videoKbps: 800 })).toEqual({ bitrate: '视频约 800 kbps' })
    expect(streamMediaInfoLines({ videoKbps: 1000, fps: 30 })).toEqual({ picture: '30 FPS', bitrate: '视频约 1 Mbps' })
    expect(streamMediaInfoLines({ videoKbps: 0 })).toEqual({})
  })
  it('多个事件补齐同一路信息，空事件保留已知数据，变化才更新', () => {
    const first = readStreamMediaInfo({ framerate: 60, videodatarate: 6000 }, 'metadata')
    const merged = mergeStreamMediaInfo(first, readStreamMediaInfo({ width: 1920, height: 1080 }, 'media-info'))
    expect(merged).toEqual({ width: 1920, height: 1080, fps: 60, videoKbps: 6000 })
    expect(mergeStreamMediaInfo(merged, {})).toBe(merged)
    expect(mergeStreamMediaInfo(merged, { videoKbps: 6000 })).toBe(merged)
    expect(mergeStreamMediaInfo(merged, { width: 1280, height: 720 })).toEqual({ width: 1280, height: 720, fps: 60, videoKbps: 6000 })
    expect(first).toEqual({ fps: 60, videoKbps: 6000 })
  })
})
