import { describe, expect, it, vi } from 'vitest'
import { createHash } from 'node:crypto'
import { mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { downloadInstaller, verifyInstaller } from '../src/main/updates/downloader'
import type { UpdateAsset } from '../src/main/updates/manifest'

const base = 'https://github.com/b1inkie/bili-stream-peek/releases/download/v0.2.0'
const name = 'Bili-Stream-Peek-Setup-0.2.0-x64.exe'
const first = Buffer.concat([Buffer.from('MZ'), Buffer.alloc(2048, 7)])
const second = Buffer.alloc(1024, 9)
const whole = Buffer.concat([first, second])
const sha512 = createHash('sha512').update(whole).digest('base64')
const partsAsset: UpdateAsset = { platform: 'win32', arch: 'x64', name, size: whole.length, sha512,
  parts: [{ url: `${base}/${name}.part1`, size: first.length }, { url: `${base}/${name}.part2`, size: second.length }] }

async function workspace() { return mkdtemp(join(tmpdir(), 'peek-download-')) }

describe('分段下载与完整校验', () => {
  it('按顺序拼接分段并在结束后通过整包 sha512/MZ 校验，进度单调递增', async () => {
    const directory = await workspace()
    try {
      const target = join(directory, name)
      const progress: number[] = []
      const request = vi.fn(async (url: string | URL | Request) => String(url).endsWith('.part1') ? new Response(first) : new Response(second))
      await downloadInstaller(partsAsset, target, new AbortController().signal, (received) => progress.push(received), request)
      expect(request).toHaveBeenCalledTimes(2)
      expect((await readFile(target)).equals(whole)).toBe(true)
      expect(progress).toEqual([first.length, whole.length])
      await expect(verifyInstaller(target, partsAsset)).resolves.toBeUndefined()
    } finally { await rm(directory, { recursive: true, force: true }) }
  })
  it('某段长度不符、段未完成或被取消时删除半包，不留下可安装文件', async () => {
    const directory = await workspace()
    try {
      const target = join(directory, name)
      const short = vi.fn(async () => new Response(first.subarray(0, 100)))
      await expect(downloadInstaller(partsAsset, target, new AbortController().signal, () => {}, short)).rejects.toThrow('不完整')
      await expect(stat(target)).rejects.toMatchObject({ code: 'ENOENT' })
      const truncated = vi.fn(async (url: string | URL | Request) => String(url).endsWith('.part1') ? new Response(first.subarray(0, 100)) : new Response(second))
      await expect(downloadInstaller(partsAsset, target, new AbortController().signal, () => {}, truncated)).rejects.toThrow('不完整')
      await expect(stat(target)).rejects.toMatchObject({ code: 'ENOENT' })
      const controller = new AbortController()
      const hanging = vi.fn(async () => new Response(new ReadableStream({ start() { controller.abort() } })))
      await expect(downloadInstaller(partsAsset, target, controller.signal, () => {}, hanging)).rejects.toThrow()
      await expect(stat(target)).rejects.toMatchObject({ code: 'ENOENT' })
    } finally { await rm(directory, { recursive: true, force: true }) }
  })
  it('单段清单仍可用；不受信任的段地址在发网前拒绝', async () => {
    const directory = await workspace()
    try {
      const target = join(directory, name)
      await writeFile(target, 'old')
      const single: UpdateAsset = { platform: 'win32', arch: 'x64', name, size: whole.length, sha512, url: `${base}/${name}` }
      await downloadInstaller(single, target, new AbortController().signal, () => {}, vi.fn(async () => new Response(whole)))
      expect((await readFile(target)).equals(whole)).toBe(true)
      const evil: UpdateAsset = { ...partsAsset, parts: [{ url: 'https://evil.example/part1', size: first.length }, partsAsset.parts![1]] }
      const request = vi.fn()
      await expect(downloadInstaller(evil, join(directory, 'evil.exe'), new AbortController().signal, () => {}, request)).rejects.toThrow('不受信任')
      expect(request).not.toHaveBeenCalled()
      await expect(downloadInstaller({ ...partsAsset, size: 1 }, join(directory, 'bad.exe'), new AbortController().signal, () => {})).rejects.toThrow('分段清单无效')
    } finally { await rm(directory, { recursive: true, force: true }) }
  })
  it('GitHub 完整附件通过官方 CDN 302 下载，保留匿名请求与整包校验', async () => {
    const directory = await workspace()
    try {
      const target = join(directory, name)
      const single: UpdateAsset = { platform: 'win32', arch: 'x64', name, size: whole.length, sha512, url: `${base}/${name}` }
      const cdn = 'https://release-assets.githubusercontent.com/github-production-release-asset/123?sig=test'
      const request = vi.fn(async (url: string | URL | Request, _init?: RequestInit) => String(url) === single.url
        ? new Response(null, { status: 302, headers: { location: cdn } })
        : new Response(whole, { headers: { 'content-length': String(whole.length) } }))
      await downloadInstaller(single, target, new AbortController().signal, () => {}, request)
      expect(request).toHaveBeenCalledTimes(2)
      expect(String(request.mock.calls[1][0])).toBe(cdn)
      for (const [, init] of request.mock.calls) expect(init).toMatchObject({ credentials: 'omit', redirect: 'manual' })
      expect((await readFile(target)).equals(whole)).toBe(true)
    } finally { await rm(directory, { recursive: true, force: true }) }
  })
  it('下载内容与签名清单不一致时拒绝（篡改或平台返回错误页）', async () => {
    const directory = await workspace()
    try {
      const target = join(directory, name)
      const tampered = Buffer.from(whole); tampered[tampered.length - 1] = 0
      const request = vi.fn(async (url: string | URL | Request) => String(url).endsWith('.part1') ? new Response(first) : new Response(tampered.subarray(first.length)))
      await expect(downloadInstaller(partsAsset, target, new AbortController().signal, () => {}, request)).rejects.toThrow('校验失败')
      await expect(stat(target)).rejects.toMatchObject({ code: 'ENOENT' })
    } finally { await rm(directory, { recursive: true, force: true }) }
  })
})
