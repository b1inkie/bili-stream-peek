export interface StreamMediaInfo {
  width?: number
  height?: number
  fps?: number
  videoKbps?: number
}

function positive(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : undefined
}
function record(value: unknown): Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {}
}

/** 只接收实际流信息；mpegts 的 fps 可能使用默认回退值，因此帧率仅取源元数据。 */
export function readStreamMediaInfo(value: unknown, source: 'metadata' | 'media-info'): StreamMediaInfo {
  const info = record(value)
  if (info.hasVideo === false) return {}
  const metadata = source === 'metadata' ? info : record(info.metadata)
  const width = positive(info.width), height = positive(info.height)
  const fps = positive(metadata.framerate)
  // FLV onMetaData 的 videodatarate 与 mpegts.videoDataRate 单位均为 kbps。
  const videoKbps = positive(source === 'metadata' ? metadata.videodatarate : info.videoDataRate) ?? positive(metadata.videodatarate)
  return {
    ...(width !== undefined && height !== undefined && Number.isInteger(width) && Number.isInteger(height) ? { width, height } : {}),
    ...(fps !== undefined ? { fps } : {}),
    ...(videoKbps !== undefined ? { videoKbps } : {})
  }
}

/** 空事件不覆盖已知数据，不把缺少码率当作 0。每次新拉流使用新的空快照。 */
export function mergeStreamMediaInfo(current: StreamMediaInfo, incoming: StreamMediaInfo): StreamMediaInfo {
  const merged = { ...current, ...incoming }
  return (['width', 'height', 'fps', 'videoKbps'] as const).every(key => current[key] === merged[key]) ? current : merged
}

function decimal(value: number): string {
  return value.toFixed(2).replace(/\.?0+$/, '')
}

export function streamMediaInfoLines(info?: StreamMediaInfo): { picture?: string; bitrate?: string } {
  if (!info) return {}
  const resolution = positive(info.width) && positive(info.height) ? `${info.width}×${info.height}` : undefined
  const fps = positive(info.fps) ? `${decimal(info.fps!)} FPS` : undefined
  const videoKbps = positive(info.videoKbps)
  return {
    ...(resolution || fps ? { picture: [resolution, fps].filter(Boolean).join(' · ') } : {}),
    ...(videoKbps !== undefined ? { bitrate: videoKbps >= 1000 ? `视频约 ${decimal(videoKbps / 1000)} Mbps` : `视频约 ${decimal(videoKbps)} kbps` } : {})
  }
}
