import type { DanmakuMessage } from './danmaku'
import { emoteAspect, splitDanmakuEmotes } from './danmaku-emote'

export const DANMAKU_SPEED = 70
export interface DanmakuFlight extends DanmakuMessage { lane: number; width: number; travel: number; duration: number; expiresAt: number }
/** 同速弹幕只在前一条完整进入后发射，忙碌时丢弃而非无限排队。 */
export function scheduleDanmaku(messages: DanmakuMessage[], laneReady: number[], surfaceWidth: number, now: number, measure: (text: string) => number): DanmakuFlight[] {
  const flights: DanmakuFlight[] = []
  for (const message of messages.slice(-30)) {
    if (now - message.receivedAt > 5000 || now < message.receivedAt - 1000) continue
    const lane = laneReady.findIndex(ready => ready <= now)
    if (lane < 0) break
    const measured = message.emotes?.length ? splitDanmakuEmotes(message).reduce((width, part) => width + (part.emote ? Math.max(22.5 * emoteAspect(part.emote), measure(part.text)) : measure(part.text)), 0) : measure(message.text)
    const width = Math.ceil(Math.max(16, Math.min(4000, measured))) + 8
    const travel = Math.max(1, surfaceWidth) + width
    const duration = travel / DANMAKU_SPEED * 1000
    laneReady[lane] = now + (width + 30) / DANMAKU_SPEED * 1000
    flights.push({ ...message, lane, width, travel, duration, expiresAt: now + duration })
  }
  return flights
}
