import { z } from 'zod'

/** 图片地址只接受B站静态表情/直播图片路径，不接收头像、签名参数、任意主机或SVG。 */
export function normalizeEmoteUrl(input: unknown): string | undefined {
  if (typeof input !== 'string' || input.length > 240) return undefined
  try {
    const url = new URL(input.startsWith('//') ? `https:${input}` : input)
    if (!['https:', 'http:'].includes(url.protocol) || !/^i[0-2]\.hdslb\.com$/.test(url.hostname) || url.port || url.username || url.password || url.search || url.hash) return undefined
    if (!/^\/bfs\/(?:emote|live)\/(?:[a-f0-9]{32}|[a-f0-9]{40})\.(?:png|gif|webp|jpe?g)$/.test(url.pathname)) return undefined
    return `https://${url.hostname}${url.pathname}`
  } catch { return undefined }
}
export const danmakuEmoteSchema = z.object({
  text: z.string().min(1).max(64), url: z.string().refine(value => normalizeEmoteUrl(value) === value),
  width: z.number().int().min(1).max(1024), height: z.number().int().min(1).max(1024), whole: z.boolean().optional()
})
export type DanmakuEmote = z.infer<typeof danmakuEmoteSchema>
export function emoteImageSource(url: string): string | undefined {
  const normalized = normalizeEmoteUrl(url)
  return normalized ? `bili-emote://image/${normalized.slice('https://'.length)}` : undefined
}
export type DanmakuPart = { text: string; emote?: DanmakuEmote }
export function splitDanmakuEmotes(message: { text: string; emotes?: DanmakuEmote[] }): DanmakuPart[] {
  const emotes = (message.emotes ?? []).slice(0, 8).filter(item => danmakuEmoteSchema.safeParse(item).success)
  const whole = emotes.find(item => item.whole && item.text === message.text)
  if (whole) return [{ text: message.text, emote: whole }]
  const parts: DanmakuPart[] = []
  let offset = 0
  while (offset < message.text.length) {
    let next = -1, match: DanmakuEmote | undefined
    for (const emote of emotes) {
      if (emote.whole) continue
      const index = message.text.indexOf(emote.text, offset)
      if (index >= 0 && (next < 0 || index < next || index === next && emote.text.length > (match?.text.length ?? 0))) { next = index; match = emote }
    }
    if (!match) { parts.push({ text: message.text.slice(offset) }); break }
    if (next > offset) parts.push({ text: message.text.slice(offset, next) })
    parts.push({ text: match.text, emote: match }); offset = next + match.text.length
  }
  return parts
}
export function emoteAspect(emote: DanmakuEmote): number { return Math.max(0.5, Math.min(3, emote.width / emote.height)) }
