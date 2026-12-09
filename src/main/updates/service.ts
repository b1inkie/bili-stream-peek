import { initialUpdateState, type UpdateState } from '../../shared/updates'
import { boundedJSON, compareVersions, publicUpdateResponse, UPDATE_MANIFEST_URL, UpdateFailure, verifyReleaseEnvelope, type ReleaseManifest, type UpdateAsset } from './manifest'
import type { UpdateEngine } from './engine'

export interface UpdateOptions {
  version: string; platform: string; arch: string; packaged: boolean; installed: boolean; publicKey: string;
  engine: () => UpdateEngine; prepareInstall: () => Promise<void>; quit: () => void; request?: typeof fetch; now?: () => number
  /** 状态变化即时推送给窗口，进度条不必等轮询。 */
  onChange?: (state: UpdateState) => void
}
/** 不自动下载/安装，无renderer指定源、路径或版本；关闭关于页不影响任务。 */
export class UpdateService {
  private state: UpdateState
  private manifest?: ReleaseManifest
  private asset?: UpdateAsset
  private engine?: UpdateEngine
  private path?: string
  private checking?: Promise<UpdateState>
  private downloading?: Promise<UpdateState>
  private installing?: Promise<UpdateState>
  private controller?: AbortController
  private timers: ReturnType<typeof setTimeout>[] = []
  private disposed = false
  constructor(private options: UpdateOptions) {
    const reason = !options.packaged ? '开发版不下载或安装更新' : options.platform !== 'win32' ? '当前只支持 Windows 安装版更新'
      : !options.installed ? '非安装版不支持应用内更新' : !options.publicKey.trim() ? '发布签名公钥尚未配置，更新已禁用' : undefined
    this.state = { ...initialUpdateState(options.version), ...(reason ? { phase: 'disabled', reason } : {}) }
  }
  status(): UpdateState { return { ...this.state } }
  private set(patch: Partial<UpdateState>): UpdateState {
    this.state = { ...this.state, ...patch }
    try { this.options.onChange?.(this.status()) } catch { /* 推送失败不影响更新流程 */ }
    return this.status()
  }
  private lastProgressAt = 0
  private error(error: unknown, fallback: string): UpdateState { return this.set({ phase: 'error', error: error instanceof UpdateFailure ? error.message : fallback }) }
  start(): void {
    if (this.state.phase === 'disabled' || this.disposed || this.timers.length) return
    this.timers.push(setTimeout(() => { void this.check() }, 8000))
    this.timers.push(setInterval(() => { void this.check() }, 4 * 60 * 60 * 1000))
  }
  check(): Promise<UpdateState> {
    if (this.disposed || this.state.phase === 'disabled') return Promise.resolve(this.status())
    if (this.checking) return this.checking
    if (this.downloading || this.installing || this.state.phase === 'ready') return Promise.resolve(this.status())
    const controller = new AbortController(); this.controller = controller
    this.set({ phase: 'checking', error: undefined })
    const operation = (async () => {
      try {
        const response = await publicUpdateResponse(UPDATE_MANIFEST_URL, AbortSignal.any([controller.signal, AbortSignal.timeout(15000)]), this.options.request)
        const manifest = verifyReleaseEnvelope(await boundedJSON(response), this.options.publicKey)
        if (this.disposed || controller.signal.aborted) return this.status()
        if (this.manifest && compareVersions(manifest.version, this.manifest.version) < 0) throw new UpdateFailure('更新源版本回退，保留已发现的新版，请稍后重试')
        const newer = compareVersions(manifest.version, this.options.version) > 0
        const asset = manifest.files.find(file => file.arch === this.options.arch && file.platform === this.options.platform)
        if (newer && !asset) throw new UpdateFailure('最新版本尚未提供当前系统架构的安装包')
        this.manifest = newer ? manifest : undefined; this.asset = newer ? asset : undefined; this.path = undefined
        return this.set({ phase: newer ? 'available' : 'latest', latestVersion: manifest.version, notes: manifest.notes, publishedAt: manifest.publishedAt,
          checkedAt: (this.options.now ?? Date.now)(), hasUpdate: newer, progress: undefined, transferred: undefined, total: asset?.size, error: undefined })
      } catch (error) { return this.disposed ? this.status() : this.error(error, '检查更新失败，请检查网络后重试；未将此结果视为最新版') }
      finally { if (this.controller === controller) this.controller = undefined }
    })()
    this.checking = operation
    void operation.finally(() => { if (this.checking === operation) this.checking = undefined })
    return operation
  }
  download(): Promise<UpdateState> {
    if (this.disposed || this.state.phase === 'disabled') return Promise.resolve(this.status())
    if (this.downloading) return this.downloading
    if (this.checking || this.installing || this.state.phase === 'ready') return Promise.resolve(this.status())
    const manifest = this.manifest, asset = this.asset
    if (!manifest || !asset) return Promise.resolve(this.error(null, '请先检查并确认有可用更新'))
    const controller = new AbortController(); this.controller = controller
    this.set({ phase: 'downloading', progress: 0, transferred: 0, total: asset.size, error: undefined })
    const operation = (async () => {
      try {
        this.engine ??= this.options.engine()
        const path = await this.engine.download(manifest, asset, controller.signal, (received, total) => {
          if (controller.signal.aborted || this.disposed) return
          const progress = Math.min(100, Math.round(received / total * 100))
          // 最多每 120ms 推送一次，保证进度条连续移动又不刷爆 IPC。
          const now = (this.options.now ?? Date.now)()
          if (progress === this.state.progress && now - this.lastProgressAt < 120) return
          this.lastProgressAt = now
          this.set({ progress, transferred: received, total })
        })
        controller.signal.throwIfAborted()
        this.set({ phase: 'verifying' })
        await this.engine.verify(path, asset)
        controller.signal.throwIfAborted()
        if (this.disposed) return this.status()
        this.path = path
        return this.set({ phase: 'ready', progress: 100, transferred: asset.size, error: undefined })
      } catch (error) {
        this.path = undefined
        return this.disposed ? this.status() : controller.signal.aborted ? this.set({ phase: 'available', progress: undefined, transferred: undefined, error: undefined }) : this.error(error, '更新下载或校验失败，未安装，请重试')
      } finally { if (this.controller === controller) this.controller = undefined }
    })()
    this.downloading = operation
    void operation.finally(() => { if (this.downloading === operation) this.downloading = undefined })
    return operation
  }
  cancel(): UpdateState { if (this.downloading && this.state.phase !== 'installing') this.controller?.abort(); return this.status() }
  install(): Promise<UpdateState> {
    if (this.disposed || this.state.phase === 'disabled') return Promise.resolve(this.status())
    if (this.installing) return this.installing
    if (!this.path || !this.asset || !this.engine || this.state.phase !== 'ready') return Promise.resolve(this.error(null, '请先下载并校验更新包'))
    const path = this.path, asset = this.asset, engine = this.engine
    this.set({ phase: 'installing', error: undefined })
    const operation = (async () => {
      try {
        await engine.verify(path, asset) // 缓存命中也要复验，且安装前再次验证，不能只相信下载事件。
        await this.options.prepareInstall()
        if (this.disposed) return this.status()
        await engine.verify(path, asset)
        if (!engine.install()) throw new UpdateFailure('安装器启动失败，未退出软件；请重新下载后重试')
        this.options.quit()
        return this.status()
      } catch (error) { this.path = undefined; return this.error(error, '本地数据保存或安装准备失败，未安装；请检查后重新下载重试') }
    })()
    this.installing = operation
    void operation.finally(() => { if (this.installing === operation) this.installing = undefined })
    return operation
  }
  dispose(): void { this.disposed = true; this.controller?.abort(); this.timers.forEach(clearTimeout); this.timers = [] }
}
