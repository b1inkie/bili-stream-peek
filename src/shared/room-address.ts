import { z } from 'zod'
import { roomIdSchema } from './contracts'
import { uidSchema } from './room-input'

export const roomAddressRequestSchema = z.object({ roomId: roomIdSchema, kind: z.enum(['room', 'space']) })
export type RoomAddressKind = z.infer<typeof roomAddressRequestSchema>['kind']
export type RoomAddressRequest = z.infer<typeof roomAddressRequestSchema>

export function publicRoomAddress(roomId: string): string {
  return `https://live.bilibili.com/${roomIdSchema.parse(roomId)}`
}

/** 不接受任意网址，数值 UID 必须安全，避免复制到另一个用户的空间。 */
export function publicSpaceAddress(uid: unknown): string {
  if (typeof uid !== 'string' && (typeof uid !== 'number' || !Number.isSafeInteger(uid))) throw new Error('暂未获取到有效的用户 UID，请稍后重试')
  const checked = uidSchema.safeParse(String(uid))
  if (!checked.success) throw new Error('暂未获取到有效的用户 UID，请稍后重试')
  return `https://space.bilibili.com/${checked.data}`
}

export const roomAddressActions = [
  { kind: 'room' as const, label: '复制直播间地址', hint: '复制这个直播间的网页链接，不会打开网页或进入直播间。' },
  { kind: 'space' as const, label: '复制空间地址', hint: '复制主播的 B 站个人空间链接；需要时只查询公开信息，不会打开空间页。' }
]
