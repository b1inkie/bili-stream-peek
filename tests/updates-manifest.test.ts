import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { generateKeyPairSync, createPrivateKey, sign } from 'node:crypto'
import { compareVersions, allowedAssetURL, boundedJSON, verifyReleaseEnvelope, type ReleaseManifest } from '../src/main/updates/manifest'

const { publicKey, privateKey } = generateKeyPairSync('ed25519')
const publicPem = publicKey.export({ type: 'spki', format: 'pem' }).toString()
const asset = (arch: 'x64' | 'arm64' = 'x64') => ({
  platform: 'win32' as const, arch,
  name: `Bili-Stream-Peek-Setup-1.2.0-${arch}.exe`,
  url: `https://github.com/b1inkie/bili-stream-peek/releases/download/v1.2.0/Bili-Stream-Peek-Setup-1.2.0-${arch}.exe`,
  size: 45 * 1024 * 1024, sha512: `${'A'.repeat(86)}==`
})
const manifest = (overrides: Partial<ReleaseManifest> = {}): ReleaseManifest => ({
  schema: 1, appId: 'local.bili.stream.peek', channel: 'stable', version: '1.2.0',
  publishedAt: '2026-12-08T00:00:00.000Z', notes: '修复若干问题', files: [asset()], ...overrides
} as ReleaseManifest)
function envelope(value: ReleaseManifest, key = privateKey) {
  const payload = Buffer.from(JSON.stringify(value), 'utf8')
  return { payload: payload.toString('base64'), signature: sign(null, payload, createPrivateKey(key.export({ type: 'pkcs8', format: 'pem' }))).toString('base64') }
}

describe('更新清单签名与版本约束', () => {
  it('只接受用内置公钥签名的清单，返回解析后的严格字段', () => {
    const signed = verifyReleaseEnvelope(envelope(manifest()), publicPem)
    expect(signed).toEqual(manifest())
    expect(signed.notes).toBe('修复若干问题')
  })
  it('篡改载荷、换签名密钥、额外字段或非法版本都拒绝，不返回部分清单', () => {
    const signed = envelope(manifest()), tampered = { ...signed, payload: Buffer.from(JSON.stringify(manifest({ version: '9.9.9' }))).toString('base64') }
    expect(() => verifyReleaseEnvelope(tampered, publicPem)).toThrow('签名或内容校验失败')
    const other = generateKeyPairSync('ed25519')
    expect(() => verifyReleaseEnvelope(envelope(manifest(), other.privateKey), publicPem)).toThrow()
    expect(() => verifyReleaseEnvelope({ ...signed, extra: 1 }, publicPem)).toThrow()
    expect(() => verifyReleaseEnvelope({ payload: signed.payload }, publicPem)).toThrow()
    expect(() => verifyReleaseEnvelope({ ...signed, payload: `${signed.payload}=` }, publicPem)).toThrow()
    for (const version of ['1.2', 'v1.2.0', '01.2.0', '1.2.0-beta', '1.2.0.3']) {
      expect(() => verifyReleaseEnvelope(envelope(manifest({ version } as Partial<ReleaseManifest>)), publicPem)).toThrow()
    }
    expect(() => verifyReleaseEnvelope(envelope({ ...manifest(), schema: 2 } as unknown as ReleaseManifest), publicPem)).toThrow()
    expect(() => verifyReleaseEnvelope(envelope({ ...manifest(), appId: 'other.app' } as unknown as ReleaseManifest), publicPem)).toThrow()
  })
  it('安装包名称、架构、大小、hash与URL必须自洽；只接受本仓库 GitHub Release', () => {
    const bad = [
      { files: [] },
      { files: [{ ...asset(), name: 'Setup.exe' }] },
      { files: [asset(), asset()] },
      { files: [{ ...asset(), size: 1024 * 1024 * 1024 }] },
      { files: [{ ...asset(), url: asset().url.replace('v1.2.0', 'v1.3.0') }] },
      { files: [{ ...asset(), url: asset().url.replace('x64.exe', 'arm64.exe') }] },
      { files: [{ ...asset(), sha512: 'tooshort' }] },
      { files: [{ ...asset(), url: 'https://evil.example/Bili-Stream-Peek-Setup-1.2.0-x64.exe' }] },
      { files: [{ ...asset(), url: 'http://gitee.com/b1inkie/bili-stream-peek-releases/releases/download/v1.2.0/a.exe' }] },
      { files: [{ ...asset(), url: 'https://gitee.com/other/repo/releases/download/v1.2.0/a.exe' }] },
      { files: [{ ...asset(), url: `${asset().url}?token=secret` }] }
    ]
    for (const patch of bad) expect(() => verifyReleaseEnvelope(envelope(manifest(patch as Partial<ReleaseManifest>)), publicPem)).toThrow()
    expect(verifyReleaseEnvelope(envelope(manifest({ files: [asset('x64'), asset('arm64')] })), publicPem).files).toHaveLength(2)
    expect(verifyReleaseEnvelope(envelope(manifest({ files: [{ ...asset(), size: 109 * 1024 * 1024 }] })), publicPem).files[0].size).toBe(109 * 1024 * 1024)
  })
  it('分段清单只接受顺序正确、总大小一致的本仓库分段，单段与分段不能并存', () => {
    const partURL = (index: number) => `${asset().url}.part${index}`
    const parts = [{ url: partURL(1), size: 1024 }, { url: partURL(2), size: 1024 }]
    const partFile = { ...asset(), url: undefined, size: 2048, parts }
    const ok = verifyReleaseEnvelope(envelope(manifest({ files: [partFile] } as unknown as Partial<ReleaseManifest>)), publicPem)
    expect(ok.files[0].parts).toHaveLength(2)
    expect(ok.files[0].url).toBeUndefined()
    const broken = [
      { files: [{ ...partFile, size: 2049 }] },
      { files: [{ ...partFile, parts: [parts[0], { ...parts[1], url: partURL(3) }] }] },
      { files: [{ ...partFile, parts: [parts[1], parts[0]] }] },
      { files: [{ ...partFile, url: asset().url }] },
      { files: [{ ...partFile, parts: [...parts, { url: partURL(3), size: 95 * 1024 * 1024 + 1 }] }] }
    ]
    for (const patch of broken) expect(() => verifyReleaseEnvelope(envelope(manifest(patch as unknown as Partial<ReleaseManifest>)), publicPem)).toThrow()
  })
  it('附件地址白名单只允许本仓库GitHub Release附件形式', () => {
    expect(allowedAssetURL(asset().url)).toBe(true)
    expect(allowedAssetURL(`${asset().url}.part1`)).toBe(true)
    for (const url of ['https://github.com/b1inkie/bili-stream-peek', 'https://github.com/b1inkie/other/releases/download/v1.0.0/a.exe', 'https://user@github.com/x', 'https://github.com:8443/x', 'ftp://github.com/x', 'https://github.evil.com/x']) {
      expect(allowedAssetURL(url)).toBe(false)
    }
  })
  it('版本必须是严格数字段比较，1.10.0大于1.9.9', () => {
    expect(compareVersions('1.10.0', '1.9.9')).toBe(1)
    expect(compareVersions('1.2.0', '1.2.0')).toBe(0)
    expect(compareVersions('0.9.0', '1.0.0')).toBe(-1)
    expect(() => compareVersions('1.2', '1.2.0')).toThrow()
  })
  it('清单读取有严格大小上限，超大响应与无效JSON都按错误处理', async () => {
    expect(await boundedJSON(Response.json({ payload: 'x' }))).toEqual({ payload: 'x' })
    await expect(boundedJSON(new Response('x'.repeat(70000)))).rejects.toThrow('超出大小限制')
    await expect(boundedJSON(new Response('not json'))).rejects.toThrow('有效清单')
  })
})

describe('更新发布密钥', () => {
  let directory = ''
  beforeEach(async () => { directory = await (await import('node:fs/promises')).mkdtemp((await import('node:path')).join((await import('node:os')).tmpdir(), 'peek-release-key-')) })
  afterEach(async () => { await (await import('node:fs/promises')).rm(directory, { recursive: true, force: true }); vi.restoreAllMocks() })
  it('一次性生成Ed25519密钥对，拒绝覆盖已有私钥；签名清单可被同一公钥验证', async () => {
    const { createReleaseKeypair, writeSignedReleaseManifest } = await import('../src/main/updates/release')
    const { readFile } = await import('node:fs/promises')
    const { publicKeyPath, privateKeyPath } = await createReleaseKeypair(directory)
    const privatePem = await readFile(privateKeyPath, 'utf8'), publicPem2 = await readFile(publicKeyPath, 'utf8')
    await expect(createReleaseKeypair(directory)).rejects.toThrow('密钥已存在')
    const output = `${directory}/updates/stable.json`
    await writeSignedReleaseManifest(manifest(), privatePem, output)
    const parsed = verifyReleaseEnvelope(JSON.parse(await readFile(output, 'utf8')), publicPem2)
    expect(parsed.version).toBe('1.2.0')
    await expect(writeSignedReleaseManifest(manifest(), 'not a key', output)).rejects.toThrow('私钥无效')
    expect((await readFile(output, 'utf8')).includes('signature')).toBe(true)
  })
})
