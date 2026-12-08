import { z } from 'zod'
import { roomIdSchema, type Result } from './contracts'

export const DANMAKU_SEND_LIMIT = 20 // 未取得平台额度时的保守回退值，不是统一平台上限。
export const DANMAKU_SEND_MAX_LIMIT = 512 // IPC与内存的安全边界，不作为账号授权额度。
export interface DanmakuSendLimit { maxLength: number; source: 'platform' | 'fallback' }
export function resolveDanmakuSendLimit(value?: Partial<DanmakuSendLimit>): DanmakuSendLimit {
  const maxLength = value?.maxLength
  return value?.source === 'platform' && typeof maxLength === 'number' && Number.isInteger(maxLength) && maxLength > 0 && maxLength <= DANMAKU_SEND_MAX_LIMIT
    ? { maxLength, source: 'platform' } : { maxLength: DANMAKU_SEND_LIMIT, source: 'fallback' }
}
export function danmakuTextProblem(text: string, maxLength = DANMAKU_SEND_LIMIT): string | undefined {
  if (!text.trim()) return '请输入弹幕内容'
  if (/[\x00-\x1f\x7f\u202a-\u202e\u2066-\u2069]/u.test(text)) return '普通弹幕不能包含换行或控制字符'
  if (Array.from(text.trim()).length > maxLength) return `当前弹幕最多${maxLength}字`
  return undefined
}
export const danmakuSendSchema = z.object({
  roomId: roomIdSchema,
  sessionId: z.string().uuid(),
  requestId: z.string().uuid(),
  // 此处只校验传输边界；实际额度必须从主进程当前进房会话读取，不能由renderer传入。
  text: z.string().max(DANMAKU_SEND_MAX_LIMIT * 2).refine(text => !danmakuTextProblem(text, DANMAKU_SEND_MAX_LIMIT), '弹幕内容无效').transform(text => text.trim())
}).strict()
export type DanmakuSendRequest = z.infer<typeof danmakuSendSchema>
export interface DanmakuSendAPI { send(input: DanmakuSendRequest): Promise<Result<null>> }
