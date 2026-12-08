import { normalizeEmoteUrl, type DanmakuEmote } from '../../shared/danmaku-emote'

/** 新旧DANMU_MSG：info[0][13]纯图片，info[0][15].extra.emots内嵌表情映射。 */
export function readDanmakuEmotes(info: unknown[], text: string): DanmakuEmote[] | undefined {
  const metadata = Array.isArray(info[0]) ? info[0] : []
  const object = (value: any) => {
    if (typeof value !== 'string') return value
    if (value.length > 32768) return undefined
    try { return JSON.parse(value) } catch { return undefined }
  }
  const image = (value: any, token: string, whole = false): DanmakuEmote | undefined => {
    const url = normalizeEmoteUrl(value?.url)
    if (!url || !token || token.length > 64) return undefined
    const dimension = (value: unknown) => typeof value === 'number' && Number.isInteger(value) && value > 0 && value <= 1024 ? value : 64
    // 纯图片正文也保留原始文字以便加载失败/无网络时回退。
    return { text: token, url, width: dimension(value.width), height: dimension(value.height), ...(whole ? { whole: true } : {}) }
  }
  const single = image(object(metadata[13]), text, true)
  if (single) return [single]
  const extra = object(metadata[15]?.extra)
  const extraSingle = image(extra, text, true)
  if (extraSingle) return [extraSingle]
  const source = extra?.emots
  if (!source || typeof source !== 'object' || Array.isArray(source)) return undefined
  const result: DanmakuEmote[] = []
  for (const token of Object.keys(source).slice(0, 64)) {
    if (!/^\[[^\[\]\x00-\x1f\x7f\u202a-\u202e\u2066-\u2069]{1,62}\]$/.test(token) || !text.includes(token)) continue
    const emote = image(source[token], token)
    if (emote) result.push(emote)
    if (result.length === 8) break
  }
  return result.length ? result : undefined
}
