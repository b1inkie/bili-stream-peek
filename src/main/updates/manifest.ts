import { createPublicKey, verify } from 'node:crypto'
import { z } from 'zod'

export const UPDATE_REPOSITORY = 'https://github.com/b1inkie/bili-stream-peek'
/** 清单直接读取仓库 main 分支的 updates/stable.json（GitHub raw，公开无需登录）。 */
export const UPDATE_MANIFEST_URL = 'https://raw.githubusercontent.com/b1inkie/bili-stream-peek/main/updates/stable.json'
/** raw 域名不可达时，匿名请求 GitHub API 中的同一路径原文；仍验证同一签名。 */
export const UPDATE_MANIFEST_API_URL = 'https://api.github.com/repos/b1inkie/bili-stream-peek/contents/updates/stable.json?ref=main'
/** GitHub Release 使用完整安装包；沿用 760MiB 的本地安全上限。 */
export const MAX_PART_BYTES = 95 * 1024 * 1024
export const MAX_INSTALLER_BYTES = 8 * MAX_PART_BYTES
const versionSchema = z.string().regex(/^(0|[1-9]\d{0,5})\.(0|[1-9]\d{0,5})\.(0|[1-9]\d{0,5})$/)
const nameSchema = z.string().regex(/^Bili-Stream-Peek-Setup-\d+\.\d+\.\d+-(x64|arm64)\.exe$/)
const partSchema = z.object({ url: z.string().max(2048), size: z.number().int().min(1).max(MAX_PART_BYTES) }).strict()
export const releaseSchema = z.object({
  schema: z.literal(1), appId: z.literal('local.bili.stream.peek'), channel: z.literal('stable'),
  version: versionSchema, publishedAt: z.string().datetime(), notes: z.string().max(16000),
  files: z.array(z.object({
    platform: z.literal('win32'), arch: z.enum(['x64', 'arm64']), name: nameSchema,
    size: z.number().int().min(1024).max(MAX_INSTALLER_BYTES), sha512: z.string().regex(/^[A-Za-z0-9+/]{86}==$/),
    /** 发布使用完整包 url；parts 仅兼容既有签名清单格式。 */
    url: z.string().max(2048).optional(), parts: z.array(partSchema).min(1).max(8).optional()
  }).strict()).min(1).max(2)
}).strict().superRefine((manifest, context) => {
  const architectures = new Set<string>()
  for (const file of manifest.files) {
    const invalid = architectures.has(file.arch) || file.name !== `Bili-Stream-Peek-Setup-${manifest.version}-${file.arch}.exe`
    architectures.add(file.arch)
    if (invalid) { context.addIssue({ code: 'custom', message: '更新文件无效' }); continue }
    if (file.parts) {
      if (file.url !== undefined) { context.addIssue({ code: 'custom', message: '更新文件不能同时使用单段与分段' }); continue }
      let total = 0
      for (const [index, part] of file.parts.entries()) {
        total += part.size
        const basename = (() => { try { return decodeURIComponent(new URL(part.url).pathname.split('/').at(-1) ?? '') } catch { return '' } })()
        if (!allowedAssetURL(part.url) || part.url !== `${UPDATE_REPOSITORY}/releases/download/v${manifest.version}/${file.name}.part${index + 1}` || basename !== `${file.name}.part${index + 1}`) context.addIssue({ code: 'custom', message: '更新分段无效' })
      }
      if (total !== file.size) context.addIssue({ code: 'custom', message: '更新分段总大小不符' })
    } else if (!file.url || !allowedAssetURL(file.url) || file.url !== `${UPDATE_REPOSITORY}/releases/download/v${manifest.version}/${file.name}`) {
      context.addIssue({ code: 'custom', message: '更新文件无效' })
    }
  }
})
export type ReleaseManifest = z.infer<typeof releaseSchema>
export type UpdateAsset = ReleaseManifest['files'][number]
export interface AssetPart { url: string; size: number }
/** 分段按顺序拼接为完整的安装包；单段视为仅有一个分段。 */
export function assetParts(asset: UpdateAsset): AssetPart[] {
  return asset.parts ?? (asset.url ? [{ url: asset.url, size: asset.size }] : [])
}
const envelopeSchema = z.object({ payload: z.string().min(1).max(40000), signature: z.string().regex(/^[A-Za-z0-9+/]{86}==$/) }).strict()
export class UpdateFailure extends Error {}
export function allowedAssetURL(input: string): boolean {
  try {
    const url = new URL(input)
    if (url.protocol !== 'https:' || url.username || url.password || url.port || url.hash || url.search) return false
    // 只接受本仓库 GitHub Release 附件地址。
    return url.hostname === 'github.com' && /^\/b1inkie\/bili-stream-peek\/releases\/download\/v[0-9.]+\/[A-Za-z0-9._-]+$/.test(url.pathname)
  } catch { return false }
}
/** 允许 GitHub 清单/附件及其 CDN 之间的受控跳转，仍不带 Cookie。 */
export function trustedUpdateHost(hostname: string): boolean {
  return ['github.com', 'api.github.com', 'raw.githubusercontent.com', 'objects.githubusercontent.com', 'release-assets.githubusercontent.com'].includes(hostname)
}
export async function publicUpdateResponse(url: string, signal: AbortSignal, request: typeof fetch = fetch): Promise<Response> {
  if (url !== UPDATE_MANIFEST_URL && url !== UPDATE_MANIFEST_API_URL && !allowedAssetURL(url)) throw new UpdateFailure('更新地址不受信任')
  let current = url
  for (let hop = 0; hop <= 3; hop++) {
    const target = new URL(current)
    if (target.protocol !== 'https:' || !trustedUpdateHost(target.hostname) || target.username || target.password || target.port || target.hash
      || (target.hostname === 'github.com' && !allowedAssetURL(current))
      || (target.hostname === 'raw.githubusercontent.com' && current !== UPDATE_MANIFEST_URL)
      || (target.hostname === 'api.github.com' && current !== UPDATE_MANIFEST_API_URL)) throw new UpdateFailure('更新地址不受信任')
    const response = await request(current, { method: 'GET', credentials: 'omit', redirect: 'manual', headers: { Accept: target.hostname === 'api.github.com' ? 'application/vnd.github.raw+json' : 'application/json, application/octet-stream;q=0.9', 'User-Agent': 'Bili-Stream-Peek-Updater' }, signal })
    if (response.status >= 300 && response.status < 400) {
      const location = response.headers.get('location')
      await response.body?.cancel()
      if (!location || hop === 3) throw new UpdateFailure('更新源跳转过多，已中止')
      current = new URL(location, current).href
      continue
    }
    if (!response.ok) {
      await response.body?.cancel()
      throw new UpdateFailure(response.status === 404 ? '更新清单或安装包尚未发布' : '无法读取 GitHub 更新源，请检查网络后重试')
    }
    return response
  }
  throw new UpdateFailure('更新源跳转过多，已中止')
}
export async function boundedJSON(response: Response, maximum = 64000): Promise<unknown> {
  const reader = response.body?.getReader()
  if (!reader) throw new UpdateFailure('更新清单为空')
  const chunks: Uint8Array[] = []; let length = 0
  try {
    while (true) {
      const part = await reader.read(); if (part.done) break
      length += part.value.byteLength
      if (length > maximum) { await reader.cancel(); throw new UpdateFailure('更新清单超出大小限制') }
      chunks.push(part.value)
    }
    return JSON.parse(Buffer.concat(chunks).toString('utf8'))
  } catch (error) { if (error instanceof UpdateFailure) throw error; throw new UpdateFailure('更新源未返回有效清单，请检查是否需要登录或验证') }
  finally { reader.releaseLock() }
}
/** 只对读取失败尝试 GitHub 自身备用入口；签名校验在读取之后，失败不切源绕过。 */
export async function readReleaseEnvelope(signal: AbortSignal, request: typeof fetch = fetch): Promise<unknown> {
  for (const [index, url] of [UPDATE_MANIFEST_URL, UPDATE_MANIFEST_API_URL].entries()) {
    signal.throwIfAborted()
    try {
      return await boundedJSON(await publicUpdateResponse(url, AbortSignal.any([signal, AbortSignal.timeout(10000)]), request))
    } catch (error) {
      if (signal.aborted || index === 1) throw error
    }
  }
  throw new UpdateFailure('无法读取 GitHub 更新清单')
}
export function verifyReleaseEnvelope(input: unknown, publicKey: string): ReleaseManifest {
  try {
    const envelope = envelopeSchema.parse(input), bytes = Buffer.from(envelope.payload, 'base64')
    if (bytes.toString('base64') !== envelope.payload) throw new Error('invalid encoding')
    const key = createPublicKey(publicKey)
    if (key.asymmetricKeyType !== 'ed25519' || !verify(null, bytes, key, Buffer.from(envelope.signature, 'base64'))) throw new Error('signature mismatch')
    return releaseSchema.parse(JSON.parse(bytes.toString('utf8')))
  } catch { throw new UpdateFailure('更新清单签名或内容校验失败，已拒绝更新') }
}
export function compareVersions(left: string, right: string): number {
  const a = versionSchema.parse(left).split('.').map(Number), b = versionSchema.parse(right).split('.').map(Number)
  for (let index = 0; index < 3; index++) if (a[index] !== b[index]) return Math.sign(a[index] - b[index])
  return 0
}
