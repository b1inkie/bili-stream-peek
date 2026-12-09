import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createPrivateKey, generateKeyPairSync, sign } from 'node:crypto'
import { UpdateService, type UpdateOptions } from '../src/main/updates/service'
import type { ReleaseManifest } from '../src/main/updates/manifest'
import type { UpdateEngine } from '../src/main/updates/engine'

const { publicKey, privateKey } = generateKeyPairSync('ed25519')
const publicPem = publicKey.export({ type: 'spki', format: 'pem' }).toString()
const asset = { platform: 'win32' as const, arch: 'x64' as const, name: 'Bili-Stream-Peek-Setup-1.2.0-x64.exe',
  url: 'https://github.com/b1inkie/bili-stream-peek/releases/download/v1.2.0/Bili-Stream-Peek-Setup-1.2.0-x64.exe', size: 2048, sha512: `${'B'.repeat(86)}==` }
const manifest = (version = '1.2.0', files = [asset]): ReleaseManifest => ({ schema: 1, appId: 'local.bili.stream.peek', channel: 'stable', version, publishedAt: '2026-12-08T00:00:00.000Z', notes: '更新说明', files })
function envelope(value: ReleaseManifest) {
  const payload = Buffer.from(JSON.stringify(value), 'utf8')
  return { payload: payload.toString('base64'), signature: sign(null, payload, createPrivateKey(privateKey.export({ type: 'pkcs8', format: 'pem' }))).toString('base64') }
}
function engine(): UpdateEngine {
  return { download: vi.fn(async (_m, _a, _s, progress: (received: number, total: number) => void) => { progress(1024, 2048); progress(2048, 2048); return '/cache/setup.exe' }),
    verify: vi.fn(async () => {}), install: vi.fn(() => true) }
}
function fixture(overrides: Partial<UpdateOptions> = {}) {
  const e = engine(), request = vi.fn(async (_url: string | URL | Request, _init?: RequestInit) => Response.json(envelope(manifest())))
  const options: UpdateOptions = { version: '1.0.0', platform: 'win32', arch: 'x64', packaged: true, installed: true, publicKey: publicPem,
    engine: () => e, prepareInstall: vi.fn(async () => {}), quit: vi.fn(), request, now: () => 1234, ...overrides }
  const service = new UpdateService(options)
  return { service, engine: e, request, options }
}
beforeEach(() => vi.useFakeTimers())
afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks() })

describe('安装在Windows正式版的显式更新流程', () => {
  it.each([
    [{ packaged: false }, '开发版'],
    [{ installed: false }, '非安装版'],
    [{ publicKey: '' }, '签名公钥'],
    [{ platform: 'linux' }, 'Windows']
  ])('不满足安全前提%s时禁用，不请求、不下载、不可能安装', async (patch, reason) => {
    const f = fixture(patch as Partial<UpdateOptions>)
    expect(f.service.status().phase).toBe('disabled')
    expect(f.service.status().reason).toContain(reason)
    expect((await f.service.check()).phase).toBe('disabled')
    expect((await f.service.download()).phase).toBe('disabled')
    expect((await f.service.install()).phase).toBe('disabled')
    f.service.start(); vi.advanceTimersByTime(4 * 60 * 60 * 1000)
    expect(f.request).not.toHaveBeenCalled()
    expect(f.engine.download).not.toHaveBeenCalled(); expect(f.engine.install).not.toHaveBeenCalled()
    f.service.dispose()
  })
  it('检查只读取固定GitHub签名清单，发现新版本仅进入available，不自动下载', async () => {
    const f = fixture()
    const state = await f.service.check()
    expect(state).toMatchObject({ phase: 'available', hasUpdate: true, latestVersion: '1.2.0', notes: '更新说明', currentVersion: '1.0.0', source: 'GitHub', checkedAt: 1234, total: 2048 })
    expect(f.request).toHaveBeenCalledTimes(1)
    const [url, init] = f.request.mock.calls[0]
    expect(String(url)).toBe('https://raw.githubusercontent.com/b1inkie/bili-stream-peek/main/updates/stable.json')
    expect(init).toMatchObject({ method: 'GET', credentials: 'omit', redirect: 'manual' })
    expect((init as RequestInit).signal).toBeInstanceOf(AbortSignal)
    expect(f.engine.download).not.toHaveBeenCalled()
    expect(f.engine.install).not.toHaveBeenCalled()
    f.service.dispose()
  })
  it('raw 网络失败时只请求固定 GitHub API 备用入口，签名错误不触发备用请求', async () => {
    const f = fixture()
    f.request.mockRejectedValueOnce(new Error('raw connection reset'))
    expect((await f.service.check()).phase).toBe('available')
    expect(f.request).toHaveBeenCalledTimes(2)
    expect(String(f.request.mock.calls[1][0])).toBe('https://api.github.com/repos/b1inkie/bili-stream-peek/contents/updates/stable.json?ref=main')
    expect(f.request.mock.calls[1][1]).toMatchObject({ credentials: 'omit', redirect: 'manual', headers: { Accept: 'application/vnd.github.raw+json' } })
    f.service.dispose()
    const invalid = fixture({ request: vi.fn(async () => Response.json({ payload: 'forged', signature: 'bad' })) })
    expect((await invalid.service.check()).phase).toBe('error')
    expect(invalid.options.request).toHaveBeenCalledTimes(1)
    invalid.service.dispose()
  })
  it('同版本或旧版本显示latest，不提供下载；签名错误与网络失败都是error而不是“最新版”', async () => {
    const same = fixture({ version: '1.2.0' })
    expect((await same.service.check()).phase).toBe('latest'); same.service.dispose()
    const older = fixture({ version: '2.0.0' })
    expect((await older.service.check()).phase).toBe('latest'); older.service.dispose()
    const forged = fixture({ request: vi.fn(async (_url: string | URL | Request, _init?: RequestInit) => Response.json({ ...envelope(manifest()), payload: Buffer.from(JSON.stringify(manifest('9.9.9'))).toString('base64') })) })
    const bad = await forged.service.check()
    expect(bad.phase).toBe('error'); expect(bad.hasUpdate).toBe(false); expect(bad.error).toContain('签名或内容校验失败'); forged.service.dispose()
    const offline = fixture({ request: vi.fn(async (_url: string | URL | Request, _init?: RequestInit) => { throw new Error('github timeout') }) })
    const failure = await offline.service.check()
    expect(failure.phase).toBe('error'); expect(failure.latestVersion).toBeUndefined(); expect(failure.hasUpdate).toBe(false)
    offline.service.dispose()
  })
  it('已发现新版后更新源回退不会把用户打回旧版，也不清空已确认的版本', async () => {
    const f = fixture()
    await f.service.check()
    const previous = { ...asset, name: 'Bili-Stream-Peek-Setup-1.1.0-x64.exe', url: asset.url.replaceAll('1.2.0', '1.1.0') }
    f.request.mockResolvedValueOnce(Response.json(envelope(manifest('1.1.0', [previous]))))
    const state = await f.service.check()
    expect(state.phase).toBe('error'); expect(state.error).toContain('回退')
    const downloaded = await f.service.download()
    expect(downloaded.phase).toBe('ready')
    f.service.dispose()
  })
  it('缺少当前架构安装包时是error，不拿其他架构冒充', async () => {
    const f = fixture({ arch: 'arm64' })
    const state = await f.service.check()
    expect(state.phase).toBe('error'); expect(state.error).toContain('架构')
    f.service.dispose()
  })
  it('只有检查后才能下载；下载只调用校验后的单个引擎入口，进度到100并进入ready', async () => {
    const f = fixture()
    expect((await f.service.download()).phase).toBe('error')
    await f.service.check()
    const states: string[] = []
    const operation = f.service.download()
    states.push(f.service.status().phase)
    const state = await operation
    expect(states).toEqual(['downloading'])
    expect(state).toMatchObject({ phase: 'ready', progress: 100, transferred: 2048 })
    expect(f.engine.download).toHaveBeenCalledTimes(1)
    expect(f.engine.verify).toHaveBeenCalledWith('/cache/setup.exe', asset)
    expect((await f.service.download()).phase).toBe('ready')
    f.service.dispose()
  })
  it('下载中再次点击复用同一任务；取消回到available，不进入ready也不安装', async () => {
    const f = fixture()
    await f.service.check()
    let release!: () => void
    f.engine.download = vi.fn((_m, _a, signal: AbortSignal) => new Promise<string>((_resolve, reject) => {
      release = () => reject(new Error('aborted'))
      signal.addEventListener('abort', release, { once: true })
    }))
    const first = f.service.download(), second = f.service.download()
    expect(f.engine.download).toHaveBeenCalledTimes(1)
    expect(f.service.cancel().phase).toBe('downloading')
    const [one, two] = await Promise.all([first, second])
    expect(one.phase).toBe('available'); expect(two.phase).toBe('available')
    expect(f.engine.verify).not.toHaveBeenCalled()
    f.service.dispose()
  })
  it('下载/校验失败保留可重试状态，错误信息不包含原始响应或本地路径', async () => {
    const f = fixture()
    await f.service.check()
    f.engine.download = vi.fn(async () => { throw new Error('/private/cache/token=abc') })
    const failed = await f.service.download()
    expect(failed.phase).toBe('error'); expect(failed.error).toBe('更新下载或校验失败，未安装，请重试'); expect(failed.error).not.toContain('/private')
    expect((await f.service.install()).phase).toBe('error')
    f.service.dispose()
  })
  it('安装前复验、刷盘、再复验，成功才启动安装并退出；任何一步失败都不安装、不退出', async () => {
    const f = fixture()
    await f.service.check(); await f.service.download()
    const order: string[] = []
    f.engine.verify = vi.fn(async () => { order.push('verify') })
    ;(f.options.prepareInstall as any).mockImplementationOnce(async () => { order.push('flush') })
    f.engine.install = vi.fn(() => { order.push('install'); return true })
    ;(f.options.quit as any).mockImplementationOnce(() => { order.push('quit') })
    const ready = await f.service.install()
    expect(ready.phase).toBe('installing')
    expect(order).toEqual(['verify', 'flush', 'verify', 'install', 'quit'])
    f.service.dispose()
  })
  it('刷盘失败或安装器启动失败时不退出软件，并要求重新下载', async () => {
    const flushFail = fixture({ prepareInstall: vi.fn(async () => { throw new Error('disk full') }) })
    await flushFail.service.check(); await flushFail.service.download()
    const failed = await flushFail.service.install()
    expect(failed.phase).toBe('error'); expect(failed.error).toContain('未安装')
    expect(flushFail.engine.install).not.toHaveBeenCalled(); expect(flushFail.options.quit).not.toHaveBeenCalled()
    expect((await flushFail.service.install()).phase).toBe('error')
    flushFail.service.dispose()
    const launchFail = fixture()
    await launchFail.service.check(); await launchFail.service.download()
    launchFail.engine.install = vi.fn(() => false)
    const launch = await launchFail.service.install()
    expect(launch.phase).toBe('error'); expect(launch.error).toContain('安装器启动失败')
    expect(launchFail.options.quit).not.toHaveBeenCalled()
    launchFail.service.dispose()
  })
  it('正常启动只安排延迟检查，不自动下载或安装；重复start和并发check不重复请求', async () => {
    const f = fixture()
    f.service.start(); f.service.start()
    expect(f.request).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(8000)
    expect(f.request).toHaveBeenCalledTimes(1)
    expect(f.engine.download).not.toHaveBeenCalled()
    const a = f.service.check(), b = f.service.check()
    expect(a).toBe(b)
    await a
    expect(f.request).toHaveBeenCalledTimes(2)
    f.service.dispose()
  })
  it('dispose后停止定时、中止下载，不再改状态或安装', async () => {
    const f = fixture()
    await f.service.check()
    f.engine.download = vi.fn((_m, _a, signal: AbortSignal) => new Promise<string>((_resolve, reject) => signal.addEventListener('abort', () => reject(new Error('aborted')), { once: true })))
    const pending = f.service.download()
    f.service.dispose()
    await pending
    expect(f.engine.install).not.toHaveBeenCalled()
    vi.advanceTimersByTime(5 * 60 * 60 * 1000)
    expect(f.request).toHaveBeenCalledTimes(1)
  })
})

describe('更新进度推送', () => {
  it('下载过程中按变化主动推送状态，不再依赖 renderer 轮询', async () => {
    const snapshots: number[] = []
    let clock = 0
    const f = fixture({ onChange: (state: { progress?: number; phase: string }) => { if (state.phase === 'downloading' && state.progress !== undefined) snapshots.push(state.progress) }, now: () => (clock += 200) })
    await f.service.check()
    f.engine.download = vi.fn(async (_m, _a, _s, progress: (received: number, total: number) => void) => {
      for (const received of [256, 512, 1024, 1536, 2048]) progress(received, 2048)
      return '/cache/setup.exe'
    })
    await f.service.download()
    expect(snapshots.slice(1)).toEqual([13, 25, 50, 75, 100]) // 首项 0 是开始下载的初始推送
    f.service.dispose()
  })
  it('同一百分比在 120ms 内不重复推送，避免高频 IPC', async () => {
    let emitted = 0
    let clock = 0
    const f = fixture({ onChange: () => { emitted++ }, now: () => (clock += 10) })
    await f.service.check()
    f.engine.download = vi.fn(async (_m, _a, _s, progress: (received: number, total: number) => void) => {
      for (let index = 0; index < 20; index++) progress(1, 2048)
      return '/cache/setup.exe'
    })
    await f.service.download()
    expect(emitted).toBeLessThan(12)
    f.service.dispose()
  })
})
