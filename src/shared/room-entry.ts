import { z } from 'zod'
import { accountIdSchema, type AccountList, type AccountResult } from './accounts'
import { roomIdSchema } from './contracts'
import type { DanmakuSendLimit } from './danmaku-send'

export const roomEntryRequestSchema = z.object({ roomId: roomIdSchema, accountId: accountIdSchema }).strict()
export interface RoomEntryStatus { roomId: string; accountId: string; accountName: string; phase: 'entering' | 'entered'; enteredAt?: number; sessionId?: string; danmakuLimit?: DanmakuSendLimit }
export interface RoomEntryAPI {
  list(): Promise<AccountResult<RoomEntryStatus[]>>
  enter(roomId: string, accountId: string): Promise<AccountResult<RoomEntryStatus>>
  leave(roomId: string): Promise<AccountResult<null>>
}
/** 只有一个可用账号时直接使用；多账号默认询问，开关开启才使用默认账号。 */
export function entryAccountChoice(list: AccountList): { kind: 'none' } | { kind: 'auto'; accountId: string } | { kind: 'choose' } {
  const available = list.accounts.filter(account => account.state !== 'expired')
  if (!available.length) return { kind: 'none' }
  if (available.length === 1) return { kind: 'auto', accountId: available[0].id }
  if (list.autoEnterDefault && available.some(account => account.id === list.activeId)) return { kind: 'auto', accountId: list.activeId! }
  return { kind: 'choose' }
}
