import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { generateKeyPairSync } from 'node:crypto'
import { createKeypair, parseArguments, signRelease, writeManifest } from '../scripts/prepare-update.mjs'
import { verifyReleaseEnvelope } from '../src/main/updates/manifest'

let directory = ''
const { publicKey, privateKey } = generateKeyPairSync('ed25519')
const publicPem = publicKey.export({ type: 'spki', format: 'pem' }).toString()
const installerName = 'Bili-Stream-Peek-Setup-0.2.0-x64.exe'
beforeEach(async () => {
  directory = await mkdtemp(join(tmpdir(), 'peek-release-'))
  await writeFile(join(directory, 'private.pem'), privateKey.export({ type: 'pkcs8', format: 'pem' }))
  await writeFile(join(directory, installerName), Buffer.concat([Buffer.from('MZ'), Buffer.alloc(4096, 1)]))
})
afterEach(async () => { await rm(directory, { recursive: true, force: true }) })

describe('发布清单生成工具', () => {
  it('小包走单段：计算大小与sha512，生成可被应用内置公钥验证的签名清单', async () => {
    const { envelope } = await signRelease({ version: '0.2.0', arch: 'x64', installer: join(directory, installerName), privateKeyPath: join(directory, 'private.pem'), notes: '修复问题', publishedAt: '2026-12-08T00:00:00.000Z' })
    const manifest = verifyReleaseEnvelope(envelope, publicPem)
    expect(manifest.version).toBe('0.2.0')
    expect(manifest.notes).toBe('修复问题')
    expect(manifest.files[0]).toMatchObject({ platform: 'win32', arch: 'x64', name: installerName, size: 4098,
      url: `https://github.com/b1inkie/bili-stream-peek/releases/download/v0.2.0/${installerName}` })
    expect(manifest.files[0].sha512).toMatch(/==$/)
    const output = join(directory, 'updates/stable.json')
    await writeManifest(output, envelope)
    expect(verifyReleaseEnvelope(JSON.parse(await readFile(output, 'utf8')), publicPem).version).toBe('0.2.0')
  })
  it('大文件同样单文件发布（GitHub 单附件上限 2GiB），不再切分分段', async () => {
    const large = Buffer.alloc(100 * 1024 * 1024 + 7, 1)
    large.write('MZ', 0)
    await writeFile(join(directory, installerName), large)
    const { envelope } = await signRelease({ version: '0.2.0', arch: 'x64', installer: join(directory, installerName), privateKeyPath: join(directory, 'private.pem') })
    expect((await readdir(directory)).some(name => name.includes('.part'))).toBe(false)
    const file = verifyReleaseEnvelope(envelope, publicPem).files[0]
    expect(file.size).toBe(large.length)
    expect(file.parts).toBeUndefined()
    expect(file.url).toBe(`https://github.com/b1inkie/bili-stream-peek/releases/download/v0.2.0/${installerName}`)
  })
  it('拒绝非法版本/架构/自定义源、过小文件和错误私钥，不生成半成品清单', async () => {
    const installer = join(directory, installerName)
    const base = { version: '0.2.0', arch: 'x64' as const, installer, privateKeyPath: join(directory, 'private.pem') }
    for (const patch of [{ version: '0.2' }, { version: 'v0.2.0' }, { arch: 'ia32' as 'x64' }]) {
      await expect(signRelease({ ...base, ...patch })).rejects.toThrow()
    }
    await expect(signRelease({ ...base, baseURL: 'https://evil.example' })).rejects.toThrow('发布')
    await writeFile(join(directory, 'tiny.exe'), 'MZ')
    await expect(signRelease({ ...base, installer: join(directory, 'tiny.exe') })).rejects.toThrow('大小')
    await expect(signRelease({ ...base, privateKeyPath: join(directory, 'missing.pem') })).rejects.toThrow('私钥')
    await writeFile(installer, Buffer.alloc(2048))
    await expect(signRelease(base)).rejects.toThrow('可执行文件')
  })
  it('命令行参数必须成对，未知参数或缺少值都失败', () => {
    expect(parseArguments(['--version', '0.2.0', '--notes', 'a b'])).toEqual({ version: '0.2.0', notes: 'a b' })
    expect(() => parseArguments(['--version'])).toThrow('缺少值')
    expect(() => parseArguments(['unknown'])).toThrow('未知参数')
    expect(() => parseArguments(['--version', '--arch', 'x64'])).toThrow('缺少值')
  })
})

describe('发布密钥生成脚本', () => {
  it('生成Ed25519密钥并可立即用于签名；已有密钥时拒绝覆盖', async () => {
    const target = join(directory, 'keys')
    const keys = await createKeypair(target)
    expect(keys.publicKey).toContain('BEGIN PUBLIC KEY')
    const { envelope } = await signRelease({ version: '0.2.0', arch: 'x64', installer: join(directory, installerName), privateKeyPath: keys.privateKeyPath, notes: '' })
    expect(verifyReleaseEnvelope(envelope, await readFile(keys.publicKeyPath, 'utf8')).version).toBe('0.2.0')
    await expect(createKeypair(target)).rejects.toThrow('已存在')
  })
})
