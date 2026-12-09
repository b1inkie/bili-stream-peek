import { NsisUpdater, Provider } from 'electron-updater'
import type { DownloadExecutorResult, DownloadUpdateOptions } from 'electron-updater/out/AppUpdater'
import type { ProviderRuntimeOptions } from 'electron-updater/out/providers/Provider'
import type { UpdateInfo, CancellationToken } from 'builder-util-runtime'
import type { ReleaseManifest, UpdateAsset } from './manifest'
import { downloadInstaller, verifyInstaller } from './downloader'
import { assetParts } from './manifest'

export interface UpdateEngine {
  download(manifest: ReleaseManifest, asset: UpdateAsset, signal: AbortSignal, progress: (received: number, total: number) => void): Promise<string>
  verify(path: string, asset: UpdateAsset): Promise<void>
  install(): boolean
}
/** 不访问generic latest.yml；provider只接受主进程已验证签名的单个不可变版本。 */
class SignedProvider extends Provider<UpdateInfo> {
  constructor(private info: UpdateInfo, private asset: UpdateAsset, runtime: ProviderRuntimeOptions) { super(runtime) }
  async getLatestVersion(): Promise<UpdateInfo> { return this.info }
  resolveFiles() { return [{ url: new URL(assetParts(this.asset)[0].url), info: { url: this.asset.name, sha512: this.asset.sha512, size: this.asset.size } }] }
}
class SignedNsisUpdater extends NsisUpdater {
  private asset?: UpdateAsset
  private signal?: AbortSignal
  private report?: (received: number, total: number) => void
  constructor(private request: typeof fetch) {
    super()
    this.logger = null
    this.autoDownload = false; this.autoInstallOnAppQuit = false; this.autoRunAppAfterInstall = true
    this.allowDowngrade = false; this.allowPrerelease = false
    this.disableWebInstaller = true; this.disableDifferentialDownload = true
    this.on('error', () => {}) // 原始下载地址/文件路径不进入全局错误日志或renderer。
  }
  async downloadSigned(manifest: ReleaseManifest, asset: UpdateAsset, signal: AbortSignal, report: (received: number, total: number) => void): Promise<string> {
    this.asset = asset; this.signal = signal; this.report = report
    const info: UpdateInfo = { version: manifest.version, releaseDate: manifest.publishedAt, files: [{ url: asset.name, sha512: asset.sha512, size: asset.size }], path: asset.name, sha512: asset.sha512 }
    const assetCopy = asset
    this.setFeedURL({ provider: 'custom', updateProvider: class extends SignedProvider {
      constructor(_options: unknown, _updater: unknown, runtime: ProviderRuntimeOptions) { super(info, assetCopy, runtime) }
    } })
    const result = await this.checkForUpdates()
    if (!result?.isUpdateAvailable || signal.aborted) throw new Error('没有可下载的新版本')
    const files = await this.downloadUpdate()
    signal.throwIfAborted()
    if (files.length !== 1 || files[0] !== this.installerPath) throw new Error('更新包路径无效')
    await verifyInstaller(files[0], asset)
    return files[0]
  }
  protected async doDownloadUpdate(options: DownloadUpdateOptions): Promise<DownloadExecutorResult> {
    const asset = this.asset, signal = this.signal, report = this.report
    if (!asset || !signal || !report) throw new Error('没有已验证的更新版本')
    return this.executeDownload({ fileExtension: 'exe', fileInfo: { url: new URL(assetParts(asset)[0].url), info: { url: asset.name, sha512: asset.sha512, size: asset.size } }, downloadUpdateOptions: options,
      task: async path => { await downloadInstaller(asset, path, signal, report, this.request) } })
  }
  launch(): boolean { return this.install(false, true) }
}
/** 仅在已安装Windows正式版且签名配置有效时创建，不在开发模式实例化。 */
export function createUpdateEngine(request: typeof fetch = fetch): UpdateEngine {
  const updater = new SignedNsisUpdater(request)
  return { download: (manifest, asset, signal, progress) => updater.downloadSigned(manifest, asset, signal, progress), verify: verifyInstaller, install: () => updater.launch() }
}
