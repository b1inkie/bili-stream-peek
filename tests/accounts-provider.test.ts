import { describe, expect, it, vi } from 'vitest'
import { BilibiliAccountProvider, readAuthCookies } from '../src/main/accounts/provider'
import { AccountError, SessionExpiredError, cookieHeader, type Credentials } from '../src/main/accounts/model'

const key = 'a'.repeat(32), signal = () => new AbortController().signal
const credentials: Credentials = { cookies: [{ name: 'SESSDATA', value: 'test-session' }, { name: 'bili_jct', value: 'test-csrf' }, { name: 'DedeUserID', value: '123' }], refreshToken: 'test-refresh' }
function response(data: unknown, cookies = false) {
  const headers = new Headers()
  if (cookies) for (const cookie of credentials.cookies) headers.append('Set-Cookie', `${cookie.name}=${cookie.value}; Domain=.bilibili.com; Path=/; Secure; Max-Age=86400`)
  return Response.json({ code: 0, data }, { headers })
}

describe('限定认证接口与凭据解析', () => {
  it('申请二维码只使用固定认证域，不带Cookie且只接受同源扫码内容', async () => {
    const request = vi.fn(async (value: URL | RequestInfo, init?: RequestInit) => {
      expect(String(value)).toBe('https://passport.bilibili.com/x/passport-login/web/qrcode/generate')
      expect(new Headers(init?.headers).has('Cookie')).toBe(false)
      expect(init?.redirect).toBe('manual')
      expect(init?.credentials).toBe('omit')
      return response({ qrcode_key: key, url: `https://passport.bilibili.com/h5-app/passport/login/scan?qrcode_key=${key}` })
    })
    const result = await new BilibiliAccountProvider(request as typeof fetch).generate(signal())
    expect(result.key).toBe(key)
    expect(request).toHaveBeenCalledTimes(1)
    const current = new BilibiliAccountProvider(vi.fn(async () => response({ qrcode_key: key, url: `https://account.bilibili.com/h5/account-h5/auth/scan-web?qrcode_key=${key}&navhide=1&from=&callback=` })) as typeof fetch)
    expect((await current.generate(signal())).key).toBe(key)
    for (const url of [`https://evil.com/?qrcode_key=${key}`, `https://passport.bilibili.com.evil.com/h5-app/passport/login/scan?qrcode_key=${key}`, `http://passport.bilibili.com/h5-app/passport/login/scan?qrcode_key=${key}`, `https://passport.bilibili.com/other?qrcode_key=${key}`]) {
      const provider = new BilibiliAccountProvider(vi.fn(async () => response({ qrcode_key: key, url })) as typeof fetch)
      await expect(provider.generate(signal())).rejects.toThrow('来源无效')
    }
  })
  it('只接纳必须Cookie与正确域，忽略第三方Cookie和跟踪字段，保留HttpOnly及过期值', () => {
    const headers = new Headers()
    headers.append('Set-Cookie', 'SESSDATA=abc%2Cdef; Domain=.bilibili.com; Secure; HttpOnly; Max-Age=3600')
    headers.append('Set-Cookie', 'bili_jct=csrf; Domain=evil.com')
    headers.append('Set-Cookie', 'DedeUserID=123; Domain=passport.bilibili.com')
    headers.append('Set-Cookie', 'buvid3=tracking; Domain=.bilibili.com')
    headers.append('Set-Cookie', 'sid=other; Domain=.biligame.com')
    const cookies = readAuthCookies(headers, 'passport.bilibili.com', [], 100000)
    expect(cookies).toEqual([{ name: 'SESSDATA', value: 'abc%2Cdef', expiresAt: 3700000 }, { name: 'DedeUserID', value: '123' }])
    expect(cookieHeader({ cookies, refreshToken: '' }, 3700001)).toBe('DedeUserID=123')
    expect(readAuthCookies(headers, 'evil.com')).toEqual([])
  })
  it('轮询明确区分未扫/待确认/过期，不带任何已保存账号Cookie', async () => {
    for (const [code, state] of [[86101, 'waiting'], [86090, 'scanned'], [86038, 'expired']] as const) {
      const request = vi.fn(async (value: URL | RequestInfo, init?: RequestInit) => {
        const url = new URL(String(value))
        expect(url.hostname).toBe('passport.bilibili.com')
        expect(url.pathname).toBe('/x/passport-login/web/qrcode/poll')
        expect(url.searchParams.get('qrcode_key')).toBe(key)
        expect(new Headers(init?.headers).has('Cookie')).toBe(false)
        return response({ code })
      })
      expect(await new BilibiliAccountProvider(request as typeof fetch).poll(key, signal())).toEqual({ state })
    }
  })
  it('成功从Set-Cookie获取完整会话，不导航返回URL，验证后UID必须匹配', async () => {
    const request = vi.fn(async (value: URL | RequestInfo, init?: RequestInit) => {
      const url = new URL(String(value))
      if (url.pathname.includes('qrcode/poll')) return response({ code: 0, refresh_token: 'test-refresh', url: 'https://evil.com/never-visit' }, true)
      expect(url.href).toBe('https://api.bilibili.com/x/web-interface/nav')
      expect(new Headers(init?.headers).get('Cookie')).toContain('SESSDATA=test-session')
      return response({ isLogin: true, mid: 123, uname: '测试用户' })
    })
    const provider = new BilibiliAccountProvider(request as typeof fetch)
    const result = await provider.poll(key, signal())
    expect(result.state).toBe('success')
    if (result.state !== 'success') throw new Error('test')
    expect(result.credentials.refreshToken).toBe('test-refresh')
    expect(await provider.identity(result.credentials, signal())).toEqual({ uid: '123', name: '测试用户' })
    expect(request).toHaveBeenCalledTimes(2)
  })
  it('跨域票据仅交换到固定bilibili认证路径，不跟随重定向、不向第三方带Cookie', async () => {
    const request = vi.fn(async (value: URL | RequestInfo, init?: RequestInit) => {
      const url = new URL(String(value))
      if (url.pathname.includes('qrcode/poll')) return response({ code: 0, refresh_token: 'test-refresh', url: 'https://passport.biligame.com/x/passport-login/web/crossDomain?ticket=test-ticket-123&gourl=https://evil.com' })
      expect(url.origin).toBe('https://passport.bilibili.com')
      expect(url.pathname).toBe('/x/passport-login/web/crossDomain')
      expect(url.searchParams.get('gourl')).toBe('https://www.bilibili.com/')
      expect(init?.redirect).toBe('manual')
      expect(new Headers(init?.headers).has('Cookie')).toBe(false)
      const headers = new Headers({ Location: 'https://evil.com/never-visit' })
      for (const cookie of credentials.cookies) headers.append('Set-Cookie', `${cookie.name}=${cookie.value}; Domain=.bilibili.com`)
      return new Response(null, { status: 302, headers })
    })
    const result = await new BilibiliAccountProvider(request as typeof fetch).poll(key, signal())
    expect(result.state).toBe('success')
    expect(request).toHaveBeenCalledTimes(2)
    const foreign = vi.fn(async () => response({ code: 0, url: 'https://evil.com/crossDomain?ticket=test-ticket-123' }))
    await expect(new BilibiliAccountProvider(foreign as typeof fetch).poll(key, signal())).rejects.toThrow('未完整')
    expect(foreign).toHaveBeenCalledTimes(1)
  })
  it('旧版URL凭据仅解析、不请求网页，SESSDATA逗号转义且不重复编码百分号', async () => {
    const url = new URL('https://passport.bilibili.com/crossDomain')
    url.searchParams.set('SESSDATA', 'abc,def%2Cghi'); url.searchParams.set('bili_jct', 'csrf'); url.searchParams.set('DedeUserID', '123')
    const request = vi.fn(async () => response({ code: 0, refresh_token: '', url: url.href }))
    const result = await new BilibiliAccountProvider(request as typeof fetch).poll(key, signal())
    if (result.state !== 'success') throw new Error('test')
    expect(cookieHeader(result.credentials)).toContain('SESSDATA=abc%2Cdef%2Cghi')
    expect(request).toHaveBeenCalledTimes(1)
  })
  it('失效与网络失败区别处理，原始异常URL/响应错误信息不回传', async () => {
    for (const result of [{ code: -101 }, { code: 0, data: { isLogin: false } }]) {
      const provider = new BilibiliAccountProvider(vi.fn(async () => Response.json(result)) as typeof fetch)
      await expect(provider.identity(credentials, signal())).rejects.toBeInstanceOf(SessionExpiredError)
    }
    const offline = new BilibiliAccountProvider(vi.fn().mockRejectedValue(new Error('https://secret/?SESSDATA=do-not-show')))
    await expect(offline.identity(credentials, signal())).rejects.toThrow('无法连接登录服务')
    await expect(offline.identity(credentials, signal())).rejects.not.toThrow('SESSDATA')
    const wrong = new BilibiliAccountProvider(vi.fn(async () => response({ isLogin: true, mid: 124, uname: '其他人' })) as typeof fetch)
    await expect(wrong.identity(credentials, signal())).rejects.toThrow('身份不匹配')
    const redirect = new BilibiliAccountProvider(vi.fn(async () => new Response(null, { status: 302, headers: { Location: 'https://evil.com' } })) as typeof fetch)
    await expect(redirect.generate(signal())).rejects.toBeInstanceOf(AccountError)
  })
})
