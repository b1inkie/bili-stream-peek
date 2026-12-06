import { AccountError, SessionExpiredError, cookieHeader, cookieSchema, cookieValue, requireCredentials, type AuthCookie, type Credentials } from './model'

const BASE = 'https://passport.bilibili.com'
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/142.0.0.0 Safari/537.36'
const PATHS = {
  generate: '/x/passport-login/web/qrcode/generate',
  poll: '/x/passport-login/web/qrcode/poll',
  nav: '/x/web-interface/nav'
}
export interface LoginChallenge { url: string; key: string }
export interface AccountIdentity { uid: string; name: string }
export type PollResult = { state: 'waiting' | 'scanned' | 'expired' } | { state: 'success'; credentials: Credentials }
export interface AccountProvider {
  generate(signal: AbortSignal): Promise<LoginChallenge>
  poll(key: string, signal: AbortSignal): Promise<PollResult>
  identity(credentials: Credentials, signal: AbortSignal): Promise<AccountIdentity>
}

/** 仅接收响应头中必需的认证Cookie，不接纳任意域名、脚本或设备追踪Cookie。 */
export function readAuthCookies(headers: Headers, host: string, previous: AuthCookie[] = [], now = Date.now()): AuthCookie[] {
  const result = new Map(previous.map(cookie => [cookie.name, cookie]))
  for (const line of headers.getSetCookie()) {
    const parts = line.split(';').map(part => part.trim()), split = parts[0].indexOf('=')
    if (split <= 0) continue
    const name = parts[0].slice(0, split), value = parts[0].slice(split + 1)
    const attrs = new Map(parts.slice(1).map(part => { const i = part.indexOf('='); return i < 0 ? [part.toLowerCase(), ''] : [part.slice(0, i).toLowerCase(), part.slice(i + 1)] }))
    const domain = attrs.get('domain')?.replace(/^\./, '').toLowerCase() || host
    if (domain !== 'bilibili.com' && domain !== 'passport.bilibili.com') continue
    if (!(host === domain || host.endsWith(`.${domain}`))) continue
    const maxAge = attrs.get('max-age'), expires = attrs.get('expires')
    const expiresAt = maxAge && /^-?\d+$/.test(maxAge) ? now + Number(maxAge) * 1000 : expires ? Date.parse(expires) : undefined
    const parsed = cookieSchema.safeParse({ name, value, ...(expiresAt !== undefined && Number.isFinite(expiresAt) && expiresAt > 0 ? { expiresAt } : {}) })
    if (!parsed.success) continue
    if (expiresAt !== undefined && expiresAt <= now) result.delete(parsed.data.name)
    else result.set(parsed.data.name, parsed.data)
  }
  return [...result.values()]
}
function trustedExchange(value: unknown): URL | undefined {
  if (typeof value !== 'string' || value.length > 16000) return undefined
  try {
    const url = new URL(value)
    if (url.protocol !== 'https:' || url.port || url.username || url.password || !['passport.bilibili.com', 'passport.biligame.com'].includes(url.hostname)) return undefined
    if (!['/crossDomain', '/x/passport-login/web/crossDomain'].includes(url.pathname)) return undefined
    return url
  } catch { return undefined }
}
async function bodyJSON(response: Response): Promise<any> {
  try { return await response.json() } catch { throw new AccountError('登录接口返回了无效结果，请稍后重试') }
}

/** 无Electron/React依赖；只有固定认证接口，不暴露任意带Cookie请求。 */
export class BilibiliAccountProvider implements AccountProvider {
  constructor(private request: typeof fetch = fetch) {}
  private async get(url: URL, signal: AbortSignal, credentials?: Credentials): Promise<Response> {
    const auth = credentials ? cookieHeader(credentials) : ''
    try {
      const response = await this.request(url, {
        headers: { 'User-Agent': UA, Referer: 'https://www.bilibili.com/', ...(auth ? { Cookie: auth } : {}) },
        credentials: 'omit', redirect: 'manual', signal: AbortSignal.any([signal, AbortSignal.timeout(12000)])
      })
      if (!response.ok) { await response.body?.cancel(); throw new AccountError(response.status === 412 || response.status === 429 ? '登录请求受到平台限制，请稍后重试' : '登录服务暂时不可用，请稍后重试') }
      return response
    } catch (error) {
      if (error instanceof AccountError) throw error
      throw new AccountError(signal.aborted ? '登录操作已取消' : '无法连接登录服务，请检查网络后重试')
    }
  }
  async generate(signal: AbortSignal): Promise<LoginChallenge> {
    const result = await bodyJSON(await this.get(new URL(PATHS.generate, BASE), signal))
    if (result.code !== 0 || !/^[a-zA-Z0-9_-]{16,128}$/.test(result.data?.qrcode_key || '')) throw new AccountError('二维码申请失败，请稍后重试')
    let url: URL
    try { url = new URL(result.data.url) } catch { throw new AccountError('登录二维码内容无效') }
    const officialRoute = url.hostname === 'passport.bilibili.com' && url.pathname === '/h5-app/passport/login/scan' || url.hostname === 'account.bilibili.com' && url.pathname === '/h5/account-h5/auth/scan-web'
    if (url.protocol !== 'https:' || !officialRoute || url.port || url.username || url.password || url.searchParams.get('qrcode_key') !== result.data.qrcode_key) throw new AccountError('登录二维码来源无效')
    return { url: url.href, key: result.data.qrcode_key }
  }
  async poll(key: string, signal: AbortSignal): Promise<PollResult> {
    if (!/^[a-zA-Z0-9_-]{16,128}$/.test(key)) throw new AccountError('二维码已失效，请重新生成')
    const url = new URL(PATHS.poll, BASE); url.searchParams.set('qrcode_key', key)
    const response = await this.get(url, signal)
    let cookies = readAuthCookies(response.headers, url.hostname)
    const result = await bodyJSON(response)
    if (result.code !== 0 || !result.data) throw new AccountError('登录状态查询失败，请稍后重试')
    const { code, refresh_token: refreshToken, url: exchangeValue } = result.data
    if (code === 86101) return { state: 'waiting' }
    if (code === 86090) return { state: 'scanned' }
    if (code === 86038) return { state: 'expired' }
    if (code !== 0) throw new AccountError('平台未确认登录，请重新生成二维码')
    let credentials: Credentials = { cookies, refreshToken: typeof refreshToken === 'string' ? refreshToken : '' }
    // 新版流程可能只返回短期跨域ticket。仅向白名单认证路径交换，绝不跟随到网页。
    if (!cookieValue(credentials, 'SESSDATA') || !cookieValue(credentials, 'bili_jct') || !cookieValue(credentials, 'DedeUserID')) {
      const exchange = trustedExchange(exchangeValue)
      if (!exchange) throw new AccountError('登录凭据未完整返回，请重新扫码')
      // 兼容旧版URL携带凭据，不将整个URL交给renderer或写入日志。
      if (exchange.searchParams.has('SESSDATA')) {
        for (const name of ['SESSDATA', 'bili_jct', 'DedeUserID', 'DedeUserID__ckMd5', 'sid']) {
          const value = exchange.searchParams.get(name)
          const parsed = cookieSchema.safeParse({ name, value: value ? value.replaceAll(',', '%2C') : '' })
          if (parsed.success && !cookies.some(cookie => cookie.name === name)) cookies.push(parsed.data)
        }
      } else {
        const ticket = exchange.searchParams.get('ticket')
        if (!ticket || !/^[a-zA-Z0-9_.~%-]{8,8192}$/.test(ticket)) throw new AccountError('登录确认票据无效，请重新扫码')
        // 不把账号Cookie发送给biligame。用同一官方票据在bilibili认证域落地。
        const target = new URL('/x/passport-login/web/crossDomain', BASE)
        target.search = new URLSearchParams({ ticket, gourl: 'https://www.bilibili.com/' }).toString()
        try {
          const exchanged = await this.request(target, { headers: { 'User-Agent': UA, Referer: 'https://passport.bilibili.com/' }, credentials: 'omit', redirect: 'manual', signal: AbortSignal.any([signal, AbortSignal.timeout(12000)]) })
          if (!(exchanged.ok || [301, 302, 303, 307, 308].includes(exchanged.status))) throw new Error()
          cookies = readAuthCookies(exchanged.headers, target.hostname, cookies)
          await exchanged.body?.cancel()
        } catch { throw new AccountError('登录确认未完成，请重新扫码；未打开网页或保存不完整凭据') }
      }
      credentials = { cookies, refreshToken: typeof refreshToken === 'string' ? refreshToken : '' }
    }
    return { state: 'success', credentials: requireCredentials(credentials) }
  }
  async identity(credentials: Credentials, signal: AbortSignal): Promise<AccountIdentity> {
    if (!cookieHeader(credentials) || !credentials.cookies.some(cookie => cookie.name === 'SESSDATA' && (!cookie.expiresAt || cookie.expiresAt > Date.now()))) throw new SessionExpiredError('登录已失效，请重新扫码')
    const response = await this.get(new URL(PATHS.nav, 'https://api.bilibili.com'), signal, credentials)
    const result = await bodyJSON(response)
    if (result.code === -101 || result.data?.isLogin === false) throw new SessionExpiredError('登录已失效，请重新扫码')
    if (result.code !== 0 || result.data?.isLogin !== true) throw new AccountError('暂时无法验证账号，已保存的登录不会被删除')
    const raw = result.data.mid
    const uid = typeof raw === 'string' ? raw : Number.isSafeInteger(raw) ? String(raw) : ''
    const expected = cookieValue(credentials, 'DedeUserID')
    if (!/^[1-9]\d{0,18}$/.test(uid) || uid !== expected || typeof result.data.uname !== 'string' || !result.data.uname.trim()) throw new AccountError('账号身份不匹配，未更新保存的登录')
    return { uid, name: result.data.uname.trim().slice(0, 100) }
  }
}
