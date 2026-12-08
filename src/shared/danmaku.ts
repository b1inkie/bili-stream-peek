import { z } from 'zod'
import { roomIdSchema, type Result } from './contracts'
import type { DanmakuEmote } from './danmaku-emote'

/** sentAt为平台发送时间（Unix毫秒）；缺失时由列表显示层回退到receivedAt。 */
export interface DanmakuContent { text: string; color: string; username?: string; sentAt?: number; emotes?: DanmakuEmote[] }
export interface DanmakuMessage extends DanmakuContent { id: number; receivedAt: number }
export type DanmakuMode = 'guest' | 'account'
export const DANMAKU_HISTORY_LIMIT = 20000
export const DANMAKU_PAGE_SIZE = 100
export interface DanmakuHistory { day: string; messages: DanmakuMessage[]; cursor: number; hasMore: boolean; storageError?: string }
export interface DanmakuBatch { phase: 'connecting' | 'connected' | 'error'; mode: DanmakuMode; revision: number; error?: string; messages: DanmakuMessage[]; cursor: number; day: string; reset: boolean; storageError?: string }
export const danmakuSubscriptionSchema = z.string().uuid()
export const danmakuReadSchema = z.object({ subscription: danmakuSubscriptionSchema, after: z.number().int().min(0).max(Number.MAX_SAFE_INTEGER) }).strict()
export const danmakuHistorySchema = z.object({ roomId: roomIdSchema, before: z.number().int().positive().max(Number.MAX_SAFE_INTEGER).optional() }).strict()
/** 只读；模式只由主进程进房会话决定。不接受账号、URL或Cookie；只返回正文、颜色、平台昵称及消息时间，不返回UID、认证token或原始消息。 */
export interface DanmakuAPI {
  start(roomId: string): Promise<Result<string>>
  read(subscription: string, after: number): Promise<Result<DanmakuBatch>>
  stop(subscription: string): Promise<Result<null>>
  history(roomId: string, before?: number): Promise<Result<DanmakuHistory>>
}
