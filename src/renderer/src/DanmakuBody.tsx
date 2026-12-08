import { useState } from 'react'
import { emoteAspect, emoteImageSource, splitDanmakuEmotes, type DanmakuEmote } from '../../shared/danmaku-emote'
import type { DanmakuContent, DanmakuMessage } from '../../shared/danmaku'
import { formatDanmakuTime } from '../../shared/danmaku-time'

export function DanmakuEmoteImage({ emote, variant = 'inline' }: { emote: DanmakuEmote; variant?: 'inline' | 'sticker' | 'preview' }) {
  const [failed, setFailed] = useState(false)
  const source = emoteImageSource(emote.url)
  if (failed || !source) return <>{emote.text}</>
  const aspect = emoteAspect(emote)
  const style = variant === 'preview' ? { width: `${Math.min(160 * aspect, 192)}px`, height: `${Math.min(160, 192 / aspect)}px` }
    : variant === 'sticker' ? { width: `clamp(${48 * aspect}px, ${3 * aspect}em, ${72 * aspect}px)` }
      : { width: `${aspect * 1.5}em` }
  return <img className={`danmaku-emote${variant === 'inline' ? '' : ` is-${variant}`}`} src={source} alt={emote.text} draggable={false} referrerPolicy="no-referrer"
    style={style} onError={() => setFailed(true)} />
}
/** 无表情仍返回原文字，既不解释HTML，也不把未识别的[文字]擅自替换。 */
export function renderDanmakuBody(message: DanmakuContent, mode: 'overlay' | 'comments' = 'overlay') {
  if (!message.emotes?.length) return message.text
  return splitDanmakuEmotes(message).map((part, index) => part.emote
    ? <DanmakuEmoteImage key={`${index}-${part.emote.url}`} emote={part.emote} variant={mode === 'comments' && part.emote.whole ? 'sticker' : 'inline'} /> : part.text)
}

/** 列表行只使用一个Hint，避免图片预览与原时间提示叠在一起；滚动画面没有交互预览。 */
export function renderDanmakuMessageHint(message: DanmakuMessage) {
  const time = formatDanmakuTime(message)
  const emotes = [...new Map(splitDanmakuEmotes(message).flatMap(part => part.emote ? [[part.emote.url, part.emote] as const] : [])).values()]
  if (!emotes.length) return time
  return <div className="danmaku-message-preview">
    <div className={`danmaku-emote-preview-grid${emotes.length > 1 ? ' has-multiple' : ''}`}>{emotes.slice(0, 4).map(emote => <DanmakuEmoteImage key={emote.url} emote={emote} variant="preview" />)}</div>
    <span className="danmaku-emote-preview-time">{time}{emotes.length > 4 ? ` · 另有${emotes.length - 4}个表情` : ''}</span>
  </div>
}
