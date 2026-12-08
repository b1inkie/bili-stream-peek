import { create } from 'zustand'
import { DANMAKU_SEND_MAX_LIMIT, danmakuTextProblem, resolveDanmakuSendLimit } from '../../shared/danmaku-send'
import { useRoomEntries, refreshRoomEntries } from './room-entry-state'

export interface DanmakuDraft { text: string; sending: boolean; error: string; notice: string }
export const emptyDanmakuDraft: Readonly<DanmakuDraft> = Object.freeze({ text: '', sending: false, error: '', notice: '' })
interface DraftState { drafts: Record<string, DanmakuDraft> }
/** 仅本次renderer内存保留，每房间独立；关闭输入或切换样式不丢草稿、不自动提交。 */
export const useDanmakuDrafts = create<DraftState>(() => ({ drafts: {} }))
function update(roomId: string, patch: Partial<DanmakuDraft>): void {
  useDanmakuDrafts.setState(state => ({ drafts: { ...state.drafts, [roomId]: { ...emptyDanmakuDraft, ...state.drafts[roomId], ...patch } } }))
}
export function setDanmakuDraft(roomId: string, text: string): void { update(roomId, { text: Array.from(text).slice(0, DANMAKU_SEND_MAX_LIMIT).join(''), error: '', notice: '' }) }
export async function sendDanmakuDraft(roomId: string): Promise<void> {
  const draft = useDanmakuDrafts.getState().drafts[roomId] ?? emptyDanmakuDraft
  if (draft.sending) return
  const session = useRoomEntries.getState().entries[roomId]
  const text = draft.text, problem = danmakuTextProblem(text, resolveDanmakuSendLimit(session?.danmakuLimit).maxLength)
  if (problem) { update(roomId, { error: problem, notice: '' }); return }
  if (session?.phase !== 'entered' || !session.sessionId) { update(roomId, { error: '请先以有效账号进入该直播间，再发送弹幕', notice: '' }); return }
  if (typeof window.peek.danmakuSend?.send !== 'function') { update(roomId, { error: '发送接口尚未更新，请通过 Portkeeper 重启 ai-test', notice: '' }); return }
  update(roomId, { sending: true, error: '', notice: '' })
  try {
    const result = await window.peek.danmakuSend.send({ roomId, sessionId: session.sessionId, requestId: crypto.randomUUID(), text })
    if (!result.ok) { update(roomId, { error: result.error }); void refreshRoomEntries().catch(() => {}); return }
    const current = useDanmakuDrafts.getState().drafts[roomId]
    // 发送期间编辑的新正文保留；平台成功仅表示请求被接受，不向接收队列伪造回声。
    update(roomId, current?.text === text ? { text: '', notice: '已发送' } : { notice: '' })
  } catch { update(roomId, { error: '发送结果未确认，请检查直播间后再决定是否重发' }) }
  finally { update(roomId, { sending: false }) }
}
