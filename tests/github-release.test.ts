import { describe, expect, it } from 'vitest'
import { loadRelease, releaseBody, verifyRemoteAsset } from '../scripts/github-release.mjs'

const file = { name: 'Bili-Stream-Peek-Setup-0.1.2-x64.exe', size: 110 * 1024 * 1024,
  url: 'https://github.com/b1inkie/bili-stream-peek/releases/download/v0.1.2/Bili-Stream-Peek-Setup-0.1.2-x64.exe',
  sha512: 'signed-hash', arch: 'x64' }
const sha256 = 'a'.repeat(64)
const asset = { name: file.name, size: file.size, browser_download_url: file.url, state: 'uploaded', digest: `sha256:${sha256}` }

describe('GitHub 发布安全检查', () => {
  it('同名远程附件必须大小、URL、状态、sha256 全部一致才允许复用', () => {
    expect(() => verifyRemoteAsset(asset, file, sha256)).not.toThrow()
    for (const patch of [{ size: file.size - 1 }, { name: 'other.exe' }, { state: 'starter' },
      { browser_download_url: 'https://example.com/a.exe' }, { digest: `sha256:${'b'.repeat(64)}` }, { digest: undefined }]) {
      expect(() => verifyRemoteAsset({ ...asset, ...patch }, file, sha256)).toThrow('拒绝覆盖')
    }
    expect(() => verifyRemoteAsset(undefined, file, sha256)).toThrow()
  })
  it('草稿允许本仓库临时 untagged 地址，公开后必须恢复签名绑定的正式 URL', () => {
    const draftAsset = { ...asset, browser_download_url: file.url.replace('v0.1.2', 'untagged-f593bb444f9b41005695') }
    expect(() => verifyRemoteAsset(draftAsset, file, sha256, true)).not.toThrow()
    expect(() => verifyRemoteAsset(draftAsset, file, sha256)).toThrow()
    for (const url of [draftAsset.browser_download_url.replace('bili-stream-peek/', 'other/'),
      `${draftAsset.browser_download_url}?token=bad`, draftAsset.browser_download_url.replace('x64.exe', 'arm64.exe')]) {
      expect(() => verifyRemoteAsset({ ...draftAsset, browser_download_url: url }, file, sha256, true)).toThrow()
    }
    expect(() => verifyRemoteAsset({ ...draftAsset, digest: 'sha256:wrong' }, file, sha256, true)).toThrow()
  })
  it('发布说明只提供 GitHub 完整 exe、清单和整包摘要', () => {
    const body = releaseBody({ notes: '修复更新', files: [file] })
    expect(body).toContain(file.url)
    expect(body).toContain('raw.githubusercontent.com/b1inkie/bili-stream-peek/main/updates/stable.json')
    expect(body).toContain(file.sha512)
    expect(body).not.toMatch(/gitee|\.part\d/i)
  })
  it('版本或架构无效时在读取凭据、文件或请求前拒绝', async () => {
    await expect(loadRelease('v0.1.2')).rejects.toThrow('版本或架构无效')
    await expect(loadRelease('0.1.2', 'ia32')).rejects.toThrow('版本或架构无效')
  })
})
