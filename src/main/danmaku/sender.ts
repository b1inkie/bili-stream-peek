import { AccountError, SessionExpiredError, cookieHeader, cookieValue, type Credentials } from '../accounts/model'
import { roomIdSchema } from '../../shared/contracts'
import { DANMAKU_SEND_LIMIT, danmakuTextProblem, resolveDanmakuSendLimit, type DanmakuSendLimit } from '../../shared/danmaku-send'

const SEND = 'https://api.live.bilibili.com/msg/send'
const LIMIT = 'https://api.live.bilibili.com/xlive/web-room/v1/index/getInfoByUser'
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/142.0.0.0 Safari/537.36'
export interface DanmakuSender { send(roomId: string, text: string, credentials: Credentials, signal: AbortSignal, maxLength?: number): Promise<void> }
/** 单次固定业务请求：不跟随重定向、不自动重试、不记录正文、Cookie或平台原始响应。 */
export class BilibiliDanmakuSender implements DanmakuSender {
  constructor(private request: typeof fetch = fetch, private now = Date.now) {}
  /** 仅显式进房后，以该房间绑定账号读取长度；不查询默认账号、不试发探测。 */
  async getLimit(roomId: string, credentials: Credentials, signal: AbortSignal): Promise<DanmakuSendLimit> {
    roomIdSchema.parse(roomId)
    if (signal.aborted) throw new AccountError('直播间会话已结束')
    const cookie = cookieHeader(credentials)
    if (!cookieValue(credentials, 'SESSDATA') || !cookieValue(credentials, 'bili_jct')) throw new SessionExpiredError('账号登录已失效，请重新扫码')
    try {
      const response = await this.request(`${LIMIT}?${new URLSearchParams({ room_id: roomId })}`, {
        method: 'GET', redirect: 'error', credentials: 'omit', signal: AbortSignal.any([signal, AbortSignal.timeout(6000)]),
        headers: { 'User-Agent': UA, Referer: `https://live.bilibili.com/${roomId}`, Origin: 'https://live.bilibili.com', Cookie: cookie }
      })
      if (!response.ok) { await response.body?.cancel(); return resolveDanmakuSendLimit() }
      const value = await response.json() as any
      if (signal.aborted) throw new AccountError('直播间会话已结束')
      if (value?.code === -101 || value?.code === -111) throw new SessionExpiredError('账号登录已失效，请重新扫码后进入直播间')
      return resolveDanmakuSendLimit(value?.code === 0 ? { maxLength: value.data?.property?.danmu?.length, source: 'platform' } : undefined)
    } catch (error) {
      if (signal.aborted) throw new AccountError('直播间会话已结束')
      if (error instanceof SessionExpiredError) throw error
      return resolveDanmakuSendLimit() // 网络/风控/无效字段回退，不泄漏平台原文或凭据。
    }
  }
  async send(roomId: string, text: string, credentials: Credentials, signal: AbortSignal, maxLength = DANMAKU_SEND_LIMIT): Promise<void> {
    roomIdSchema.parse(roomId)
    const problem = danmakuTextProblem(text, maxLength)
    if (problem) throw new AccountError(problem)
    const cookie = cookieHeader(credentials), csrf = cookieValue(credentials, 'bili_jct')
    if (!cookie || !csrf || !cookieValue(credentials, 'SESSDATA')) throw new SessionExpiredError('账号登录已失效，请重新扫码')
    if (signal.aborted) throw new AccountError('直播间会话已结束，未发送')
    try {
      const response = await this.request(SEND, {
        method: 'POST', redirect: 'error', credentials: 'omit', signal: AbortSignal.any([signal, AbortSignal.timeout(12000)]),
        headers: { 'User-Agent': UA, Referer: `https://live.bilibili.com/${roomId}`, Origin: 'https://live.bilibili.com', Cookie: cookie },
        body: new URLSearchParams({ roomid: roomId, msg: text.trim(), rnd: String(Math.floor(this.now() / 1000)), fontsize: '25', color: '16777215', mode: '1', bubble: '0', room_type: '0', csrf, csrf_token: csrf })
      })
      if (!response.ok) { await response.body?.cancel(); throw new AccountError('发送结果未确认，请检查直播间后再决定是否重发') }
      const value = await response.json() as { code?: number; message?: unknown; msg?: unknown }
      if (value.code === -101 || value.code === -111) throw new SessionExpiredError('账号登录已失效，请重新扫码后进入直播间')
      if (value.code === 10031) throw new AccountError('发送过于频繁，请稍后手动重试')
      if (value.code === 1003212 || value.code === -500) throw new AccountError('平台拒绝发送，请检查字数、禁言或账号限制')
      // code=0但非空msg也可能表示拦截，不能清草稿并伪装成功。
      if (value.code !== 0 || [value.msg, value.message].some(message => typeof message === 'string' && message.trim() && message !== '0')) throw new AccountError('平台未接受弹幕，请检查禁言、等级或内容限制后重试')
    } catch (error) {
      if (error instanceof AccountError) throw error
      throw new AccountError('发送结果未确认，请检查直播间后再决定是否重发')
    }
  }
}
