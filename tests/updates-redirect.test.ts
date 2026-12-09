import { describe, expect, it, vi } from 'vitest'
import { publicUpdateResponse, trustedUpdateHost, UpdateFailure } from '../src/main/updates/manifest'

const raw = 'https://raw.githubusercontent.com/b1inkie/bili-stream-peek/main/updates/stable.json'
const signed = 'https://objects.githubusercontent.com/github-production-release-asset-2e65be/1?X-Amz-Signature=abc'
const redirect = (location: string | null, status = 302) => new Response(null, { status, headers: location ? { location } : {} })

describe('GitHub 更新地址的受控跳转', () => {
  it('raw 清单 302 到 objects.githubusercontent.com 签名地址时跟随一次并返回内容', async () => {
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
  it('拒绝跳到非 GitHub 域名、http、带凭据或端口，以及超过 3 次跳转', async () => {
    for (const location of ['https://evil.example/x', 'http://raw.githubusercontent.com/x', 'https://user:pass@github.com/x', 'https://github.com:8443/x']) {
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
    await expect(publicUpdateResponse(raw, new AbortController().signal, server)).rejects.toThrow('无法读取 GitHub 更新源')
    const redirected = vi.fn(async (url: string | URL | Request) => String(url) === raw ? redirect(signed) : new Response(null, { status: 403 }))
    await expect(publicUpdateResponse(raw, new AbortController().signal, redirected)).rejects.toThrow('无法读取 GitHub 更新源')
  })
  it('域名白名单只包含 GitHub 及其内容域', () => {
    for (const host of ['github.com', 'api.github.com', 'raw.githubusercontent.com', 'objects.githubusercontent.com', 'release-assets.githubusercontent.com']) expect(trustedUpdateHost(host)).toBe(true)
    for (const host of ['github.com.evil.com', 'evilgithub.com', 'gitee.com', 'user-images.githubusercontent.com', 'evil.githubusercontent.com', 'localhost', '127.0.0.1']) expect(trustedUpdateHost(host)).toBe(false)
  })
  it('只从固定清单或本仓库附件开始请求，拒绝任意 GitHub 路径和伪装内容子域', async () => {
    for (const url of ['https://api.github.com/repos/other/repo/contents/file', 'https://github.com/other/repo/file', 'https://raw.githubusercontent.com/other/repo/main/file', signed]) {
      const request = vi.fn()
      await expect(publicUpdateResponse(url, new AbortController().signal, request)).rejects.toThrow('不受信任')
      expect(request).not.toHaveBeenCalled()
    }
    for (const location of ['https://evil.githubusercontent.com/file', 'https://github.com/other/repo/file', `${signed}#fragment`]) {
      const request = vi.fn(async () => redirect(location))
      await expect(publicUpdateResponse(raw, new AbortController().signal, request)).rejects.toThrow('不受信任')
      expect(request).toHaveBeenCalledTimes(1)
    }
  })
})
