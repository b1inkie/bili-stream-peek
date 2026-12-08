import { qualityQnSchema, type Quality, type QualityLevel, type QualityPreference } from './contracts'

// 仅用于首次播放策略，不作为卡片的实际画质选项。
export const qualityPreferenceOptions = [
  { value: 'preview', label: '最低可用档（默认）' },
  { value: 'high', label: '最高可用档' }
]

export function qualityRequestQn(quality: Quality): number {
  return typeof quality === 'number' ? quality : quality === 'preview' ? 80 : 10000
}

function readQn(value: unknown): number | undefined {
  const numeric = typeof value === 'string' && /^[1-9]\d*$/.test(value) ? Number(value) : value
  const result = qualityQnSchema.safeParse(numeric)
  return result.success ? result.data : undefined
}

/** accept_qn 才是当前流可用档；g_qn_desc 只提供名称，不能用它扩充选项。 */
export function availableQualityLevels(currentQn: number, accepted: unknown, descriptions: unknown): QualityLevel[] {
  const ids = new Set([qualityQnSchema.parse(currentQn)])
  if (Array.isArray(accepted)) for (const value of accepted) {
    const qn = readQn(value)
    if (qn !== undefined) ids.add(qn)
  }
  const names = new Map<number, string>()
  if (Array.isArray(descriptions)) for (const item of descriptions) {
    if (!item || typeof item !== 'object') continue
    const qn = readQn(item.qn)
    if (qn !== undefined && typeof item.desc === 'string' && item.desc.trim()) names.set(qn, item.desc.trim().slice(0, 64))
  }
  return [...ids].sort((a, b) => a - b).map(qn => ({ qn, label: names.get(qn) || `画质 ${qn}` }))
}

export function preferredQualityQn(quality: QualityPreference, levels: QualityLevel[]): number | undefined {
  const ids = levels.map(level => level.qn)
  return ids.length ? (quality === 'preview' ? Math.min(...ids) : Math.max(...ids)) : undefined
}

export function qualityFeedback(actual?: string, paused = false, pending?: string): string {
  if (pending) return `待播放：${pending}${actual ? `；上次实际：${actual}` : ''}`
  if (!actual) return '播放后获取实际可用画质'
  return `${paused ? '上次实际' : '实际画质'}：${actual}`
}
