import { describe, expect, it, vi } from 'vitest'
import { publicUpdateResponse, trustedUpdateHost, UpdateFailure } from '../src/main/updates/manifest'

const raw = 'https://gitee.com/b1inkie/bili-stream-peek-releases/raw/main/updates/stable.json'
const signed = 'https://raw.giteeusercontent.com/b1inkie/bili-stream-peek-releases/raw/main/updates/stable.json?signature=abc'
const redirect = (location: string | null, status = 302) => new Response(null, { status, headers: location ? { location } : {} })

describe('Gitee 更新地址的受控跳转', () => {
  it('raw 地址 302 到 giteeusercontent 签名地址时跟随一次并返回内容', async () => {
    const request = vi.fn(async (url: string | URL | Request, _init?: RequestInit) => String(url) === raw ? redirect(signed) : new Response('{"ok":1}'))
    const response = await publicUpdateResponse(raw, new AbortController().signal, request)
    expect(await response.json()).toEqual({ ok: 1 })
    expect(request).toHaveBeenCalledTimes(2)
    expect(String(request.mock.calls[1][0])).toBe(signed)
    for (const [, init] of request.mock.calls) {
      expect(init).toMatchObject({ method: 'GET', credentials: 'omit', redirect: 'manual' })
      expect((init as RequestInit).headers).not.toHaveProperty('Cookie')
    }
  })
  it('拒绝跳到非 Gitee 域名、http、带凭据或端口，以及超过 3 次跳转', async () => {
    for (const location of ['https://evil.example/x', 'http://gitee.com/x', 'https://user:pass@gitee.com/x', 'https://gitee.com:8443/x']) {
      const request = vi.fn(async () => redirect(location))
      await expect(publicUpdateResponse(raw, new AbortController().signal, request)).rejects.toBeInstanceOf(UpdateFailure)
    }
    const loop = vi.fn(async () => redirect(raw))
    await expect(publicUpdateResponse(raw, new AbortController().signal, loop)).rejects.toThrow('跳转过多')
    expect(loop).toHaveBeenCalledTimes(4)
    const missing = vi.fn(async () => redirect(null))
    await expect(publicUpdateResponse(raw, new AbortController().signal, missing)).rejects.toThrow('跳转过多')
  })
  it('404 明确提示尚未发布，其他状态统一为网络错误；跳转后的最终错误同样脱敏', async () => {
    const notFound = vi.fn(async () => new Response(null, { status: 404 }))
    await expect(publicUpdateResponse(raw, new AbortController().signal, notFound)).rejects.toThrow('尚未发布')
    const server = vi.fn(async () => new Response('html login page', { status: 500 }))
    await expect(publicUpdateResponse(raw, new AbortController().signal, server)).rejects.toThrow('无法读取 Gitee 更新源')
    const redirected = vi.fn(async (url: string | URL | Request) => String(url) === raw ? redirect(signed) : new Response(null, { status: 403 }))
    await expect(publicUpdateResponse(raw, new AbortController().signal, redirected)).rejects.toThrow('无法读取 Gitee 更新源')
  })
  it('域名白名单只包含 Gitee 及其内容域', () => {
    for (const host of ['gitee.com', 'raw.giteeusercontent.com', 'giteeusercontent.com', 'file.gitee.com']) expect(trustedUpdateHost(host)).toBe(true)
    for (const host of ['gitee.com.evil.com', 'evilgitee.com', 'github.com', 'localhost', '127.0.0.1']) expect(trustedUpdateHost(host)).toBe(false)
  })
})
