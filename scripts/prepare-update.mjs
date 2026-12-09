#!/usr/bin/env node
// 发布工具：计算安装包 sha512/大小，必要时分段（Gitee 单附件 100MiB 限制），生成 Ed25519 签名清单。
// 私钥只从文件读取，绝不打印；输出只写清单与分段文件。
import { createHash, createPrivateKey, generateKeyPairSync, sign } from 'node:crypto'
import { createReadStream } from 'node:fs'
import { pathToFileURL } from 'node:url'
import { mkdir, open, readFile, rename, rm, stat, writeFile } from 'node:fs/promises'
import { dirname, resolve } from 'node:path'
import { join } from 'node:path'
import { randomUUID } from 'node:crypto'

const VERSION = /^(0|[1-9]\d{0,5})\.(0|[1-9]\d{0,5})\.(0|[1-9]\d{0,5})$/
const NAME = /^Bili-Stream-Peek-Setup-\d+\.\d+\.\d+-(x64|arm64)\.exe$/
const ASSET_BASE = 'https://gitee.com/b1inkie/bili-stream-peek-releases'
/** Gitee 社区版单附件上限 100MiB，分段留出余量。 */
export const PART_LIMIT = 95 * 1024 * 1024
export const MAX_INSTALLER = 8 * PART_LIMIT
const DEFAULT_PART = 90 * 1024 * 1024

export function parseArguments(argv) {
  const values = {}
  for (let index = 0; index < argv.length; index++) {
    const key = argv[index]
    if (!key.startsWith('--')) throw new Error(`未知参数：${key}`)
    const value = argv[++index]
    if (value === undefined || value.startsWith('--')) throw new Error(`参数缺少值：${key}`)
    values[key.slice(2)] = value
  }
  return values
}

async function fileHash(path) {
  const hash = createHash('sha512')
  for await (const chunk of createReadStream(path)) hash.update(chunk)
  return hash.digest('base64')
}

/** 按 exact 字节切分，分段名固定为 <安装包名>.partN，供客户端顺序拼接。 */
async function splitInstaller(source, name, partBytes) {
  const directory = dirname(source)
  const input = await open(source, 'r')
  const parts = []
  try {
    let index = 0
    while (true) {
      const partPath = join(directory, `${name}.part${index + 1}`)
      const output = await open(partPath, 'w', 0o600)
      let written = 0
      const buffer = Buffer.allocUnsafe(Math.min(1024 * 1024, partBytes))
      try {
        while (written < partBytes) {
          const { bytesRead } = await input.read(buffer, 0, Math.min(buffer.length, partBytes - written), null)
          if (!bytesRead) break
          await output.write(buffer, 0, bytesRead, written)
          written += bytesRead
        }
        await output.sync()
      } finally { await output.close() }
      if (!written) { await rm(partPath, { force: true }); break }
      parts.push({ path: partPath, name: `${name}.part${index + 1}`, size: written })
      index++
      if (written < partBytes) break
    }
  } finally { await input.close() }
  return parts
}

export async function signRelease({ version, arch, installer, privateKeyPath, notes = '', publishedAt, baseURL = ASSET_BASE, partBytes = DEFAULT_PART }) {
  if (!VERSION.test(version)) throw new Error('版本号必须是 x.y.z')
  if (baseURL !== ASSET_BASE) throw new Error('发布源必须是已固定的 Gitee 分发仓库')
  if (arch !== 'x64' && arch !== 'arm64') throw new Error('架构只支持 x64 / arm64')
  if (!Number.isInteger(partBytes) || partBytes < 1024 || partBytes > PART_LIMIT) throw new Error(`分段大小必须在 1KiB~${PART_LIMIT} 之间`)
  const name = `Bili-Stream-Peek-Setup-${version}-${arch}.exe`
  if (!NAME.test(name)) throw new Error('安装包名称不符合发布约定')
  const info = await stat(installer)
  if (!info.isFile() || info.size < 1024 || info.size > MAX_INSTALLER) throw new Error('安装包大小超出发布限制')
  let key
  try { key = createPrivateKey(await readFile(privateKeyPath, 'utf8')) } catch { throw new Error('无法读取发布私钥') }
  if (key.asymmetricKeyType !== 'ed25519') throw new Error('发布私钥必须是 Ed25519')
  const sha512 = await fileHash(installer)
  const release = (file) => ({ schema: 1, appId: 'local.bili.stream.peek', channel: 'stable', version,
    publishedAt: publishedAt ?? new Date().toISOString(), notes: String(notes).slice(0, 16000), files: [file] })
  let parts = []
  let file
  if (info.size <= Math.min(partBytes, PART_LIMIT)) {
    file = { platform: 'win32', arch, name, url: `${baseURL}/releases/download/v${version}/${name}`, size: info.size, sha512 }
  } else {
    parts = await splitInstaller(installer, name, partBytes)
    const total = parts.reduce((sum, part) => sum + part.size, 0)
    if (total !== info.size) throw new Error('分段总大小与安装包不一致')
    file = { platform: 'win32', arch, name, size: info.size, sha512,
      parts: parts.map(part => ({ url: `${baseURL}/releases/download/v${version}/${part.name}`, size: part.size })) }
  }
  const payload = Buffer.from(JSON.stringify(release(file)), 'utf8')
  return { envelope: { payload: payload.toString('base64'), signature: sign(null, payload, key).toString('base64') }, parts }
}

export async function writeManifest(output, envelope) {
  const target = resolve(output), temporary = `${dirname(target)}/.update-${randomUUID()}.tmp`
  try { await mkdir(dirname(target), { recursive: true }); await writeFile(temporary, JSON.stringify(envelope), { flag: 'wx', mode: 0o600 }); await rename(temporary, target) }
  finally { await rm(temporary, { force: true }).catch(() => {}) }
}

/** 一次性生成发布密钥；已有任一文件时拒绝覆盖，避免信任锚被悄悄轮换。 */
export async function createKeypair(directory) {
  const target = resolve(directory)
  await mkdir(target, { recursive: true, mode: 0o700 })
  const privateKeyPath = join(target, 'release-ed25519-private.pem')
  const publicKeyPath = join(target, 'release-ed25519-public.pem')
  for (const path of [privateKeyPath, publicKeyPath]) {
    try { await stat(path); throw new Error('发布密钥已存在，拒绝覆盖') }
    catch (error) { if (error.code !== 'ENOENT') throw error }
  }
  const { publicKey, privateKey } = generateKeyPairSync('ed25519')
  await writeFile(privateKeyPath, privateKey.export({ type: 'pkcs8', format: 'pem' }), { flag: 'wx', mode: 0o600 })
  await writeFile(publicKeyPath, publicKey.export({ type: 'spki', format: 'pem' }), { flag: 'wx', mode: 0o644 })
  return { privateKeyPath, publicKeyPath, publicKey: publicKey.export({ type: 'spki', format: 'pem' }).toString() }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const args = parseArguments(process.argv.slice(2))
    if (args['init-keys']) {
      const keys = await createKeypair(args['init-keys'])
      if (args['write-config']) {
        await writeFile(resolve(args['write-config']), JSON.stringify({ installation: 'nsis', publicKey: keys.publicKey }, null, 2) + String.fromCharCode(10))
      }
      process.stdout.write(`已生成发布密钥：${keys.privateKeyPath}\n公钥：${keys.publicKeyPath}\n`)
      if (args['write-config']) process.stdout.write(`已写入更新配置：${resolve(args['write-config'])}\n`)
      process.exit(0)
    }
    for (const required of ['version', 'arch', 'installer', 'private-key', 'output']) if (!args[required]) throw new Error(`缺少 --${required}`)
    const notes = args['notes-file'] ? await readFile(args['notes-file'], 'utf8') : (args.notes ?? '')
    const result = await signRelease({ version: args.version, arch: args.arch, installer: args.installer, privateKeyPath: args['private-key'], notes,
      publishedAt: args['published-at'], baseURL: args['base-url'], partBytes: args['part-bytes'] ? Number(args['part-bytes']) : undefined })
    await writeManifest(args.output, result.envelope)
    process.stdout.write(`已生成签名清单：${resolve(args.output)}\n`)
    for (const part of result.parts) process.stdout.write(`分段：${part.path}（${part.size} 字节）\n`)
    if (result.parts.length) process.stdout.write(`需上传 ${result.parts.length} 个分段附件到 Gitee Release。\n`)
  } catch (error) { process.stderr.write(`发布清单生成失败：${error.message}\n`); process.exitCode = 1 }
}
