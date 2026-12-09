import { createHash } from 'node:crypto'
import { createReadStream } from 'node:fs'
import { open, rm, stat } from 'node:fs/promises'
import type { UpdateAsset } from './manifest'
import { allowedAssetURL, assetParts, publicUpdateResponse, UpdateFailure } from './manifest'

export async function verifyInstaller(path: string, asset: UpdateAsset): Promise<void> {
  const info = await stat(path)
  if (!info.isFile() || info.size !== asset.size) throw new UpdateFailure('更新包大小不符，已拒绝安装')
  const hash = createHash('sha512')
  let prefix = Buffer.alloc(0)
  for await (const bytes of createReadStream(path)) {
    if (!prefix.length) prefix = Buffer.from(bytes).subarray(0, 2)
    hash.update(bytes)
  }
  if (prefix[0] !== 77 || prefix[1] !== 90 || hash.digest('base64') !== asset.sha512) throw new UpdateFailure('更新包校验失败，已拒绝安装')
}
/** 完整包下载（兼容既有分段）；仅受控跟随 GitHub CDN，不带 Cookie，失败清理半包。 */
export async function downloadInstaller(asset: UpdateAsset, path: string, signal: AbortSignal,
  progress: (received: number, total: number) => void, request: typeof fetch = fetch): Promise<void> {
  const parts = assetParts(asset)
  if (!parts.length || parts.length > 8 || parts.reduce((sum, part) => sum + part.size, 0) !== asset.size) throw new UpdateFailure('更新分段清单无效')
  let file: Awaited<ReturnType<typeof open>> | undefined
  try {
    file = await open(path, 'w', 0o600)
    let received = 0
    for (const part of parts) {
      signal.throwIfAborted()
      if (!allowedAssetURL(part.url)) throw new UpdateFailure('更新下载地址不受信任')
      const response = await publicUpdateResponse(part.url, signal, request)
      const header = response.headers.get('content-length')
      if (header !== null && Number(header) !== part.size) { await response.body?.cancel(); throw new UpdateFailure('更新分段长度与签名清单不符') }
      const reader = response.body?.getReader()
      if (!reader) throw new UpdateFailure('更新分段为空')
      let partReceived = 0
      try {
        while (true) {
          signal.throwIfAborted()
          const chunk = await reader.read(); if (chunk.done) break
          partReceived += chunk.value.byteLength
          received += chunk.value.byteLength
          if (partReceived > part.size || received > asset.size) throw new UpdateFailure('更新包超过签名清单的大小')
          // FileHandle.writeFile负责完整写入本块；分段按顺序追加到同一文件。
          await file.writeFile(chunk.value)
          progress(received, asset.size)
        }
      } finally { await reader.cancel().catch(() => {}); reader.releaseLock() }
      if (partReceived !== part.size) throw new UpdateFailure('更新分段下载不完整，请重试')
    }
    signal.throwIfAborted()
    await file.sync(); await file.close(); file = undefined
    await verifyInstaller(path, asset)
  } catch (error) {
    await file?.close().catch(() => {})
    await rm(path, { force: true }).catch(() => {})
    throw error
  }
}
