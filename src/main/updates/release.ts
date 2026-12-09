import { createPrivateKey, generateKeyPairSync, sign } from 'node:crypto'
import { access, mkdir, rename, rm, writeFile } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import { randomUUID } from 'node:crypto'
import type { ReleaseManifest } from './manifest'
import { releaseSchema, UpdateFailure } from './manifest'

/** 签名覆盖payload确切字节；客户端用内置公钥验证，镜像无法同时篡改版本与hash。 */
export async function writeSignedReleaseManifest(manifest: ReleaseManifest, privateKeyPem: string, output: string): Promise<void> {
  let key
  try { key = createPrivateKey(privateKeyPem) } catch { throw new UpdateFailure('发布私钥无效') }
  if (key.asymmetricKeyType !== 'ed25519') throw new UpdateFailure('发布密钥必须是Ed25519')
  const release = releaseSchema.parse(manifest), payload = Buffer.from(JSON.stringify(release), 'utf8')
  const envelope = { payload: payload.toString('base64'), signature: sign(null, payload, key).toString('base64') }
  const target = resolve(output), temporary = join(dirname(target), `.update-${randomUUID()}.tmp`)
  try { await mkdir(dirname(target), { recursive: true }); await writeFile(temporary, JSON.stringify(envelope), { flag: 'wx', mode: 0o600 }); await rename(temporary, target) }
  finally { await rm(temporary, { force: true }).catch(() => {}) }
}

/** 发布人员一次性生成；私钥不得提交、不得打印，已有密钥时拒绝覆盖信任锚。 */
export async function createReleaseKeypair(outputDirectory: string): Promise<{ publicKeyPath: string; privateKeyPath: string }> {
  const directory = resolve(outputDirectory)
  await mkdir(directory, { recursive: true, mode: 0o700 })
  const privateKeyPath = join(directory, 'release-ed25519-private.pem'), publicKeyPath = join(directory, 'release-ed25519-public.pem')
  for (const path of [privateKeyPath, publicKeyPath]) {
    try { await access(path); throw new UpdateFailure('密钥已存在；拒绝覆盖以免信任锚轮换或私钥丢失') }
    catch (error) { if (error instanceof UpdateFailure) throw error; if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw new UpdateFailure('无法检查发布密钥目录权限') }
  }
  const { publicKey, privateKey } = generateKeyPairSync('ed25519')
  await writeFile(privateKeyPath, privateKey.export({ type: 'pkcs8', format: 'pem' }), { flag: 'wx', mode: 0o600 })
  try { await writeFile(publicKeyPath, publicKey.export({ type: 'spki', format: 'pem' }), { flag: 'wx', mode: 0o644 }) }
  catch (error) { await rm(privateKeyPath, { force: true }); throw error }
  return { publicKeyPath, privateKeyPath }
}
