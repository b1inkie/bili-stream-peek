import { z } from 'zod'
import { roomIdSchema } from './contracts'
import type { LiveState } from './live-status'

export const uidSchema = z.string().trim().regex(/^[1-9]\d{0,18}$/, '请输入有效的用户 UID')
export const roomInputSchema = z.object({ value: z.string().trim().min(1).max(512), kind: z.enum(['room', 'uid']) })
export type RoomInput = z.infer<typeof roomInputSchema>
export interface RoomLookup { roomId: string; uid?: string; anchor?: string; title?: string; liveState?: LiveState }

export function roomInputHint(kind: RoomInput['kind']): string {
  return kind === 'uid' ? '请输入有效的用户 UID 或 B 站空间链接' : '请输入有效的直播间 ID 或直播间链接'
}

/** 类型明确分开；网址仅提取 ID，从不访问页面或跟随短链。 */
export function parseRoomInput(input: RoomInput): { kind: 'room' | 'uid'; id: string } {
  const checked = roomInputSchema.safeParse(input)
  if (!checked.success) throw new Error(roomInputHint(input?.kind))
  const { value, kind } = checked.data
  const parseId = (id: string) => {
    const result = (kind === 'uid' ? uidSchema : roomIdSchema).safeParse(id)
    if (!result.success) throw new Error(roomInputHint(kind))
    return { kind, id: result.data }
  }
  if (/^\d+$/.test(value)) return parseId(value)
  const explicitUid = /^uid\s*[:：]\s*(\d+)$/i.exec(value)
  if (explicitUid) {
    if (kind !== 'uid') throw new Error('这是用户 UID，请切换为“用户空间”')
    return parseId(explicitUid[1])
  }
  let url: URL
  try {
    if (/[\s\\]/.test(value)) throw new Error()
    const address = /^(live|space)\.bilibili\.com\//i.test(value) ? `https://${value}` : value.startsWith('//') ? `https:${value}` : value
    url = new URL(address)
    if (!['https:', 'http:'].includes(url.protocol) || url.username || url.password || url.port) throw new Error()
  } catch { throw new Error(roomInputHint(kind)) }
  const urlKind = url.hostname === 'live.bilibili.com' ? 'room' : url.hostname === 'space.bilibili.com' ? 'uid' : undefined
  if (!urlKind) throw new Error(roomInputHint(kind))
  if (urlKind !== kind) throw new Error(urlKind === 'uid' ? '这是用户空间链接，请切换为“用户空间”' : '这是直播间链接，请切换为“直播间”')
  const match = (kind === 'room' ? /^\/(?:h5\/)?(\d+)\/?$/ : /^\/(\d+)\/?$/).exec(url.pathname)
  if (!match) throw new Error(roomInputHint(kind))
  return parseId(match[1])
}
