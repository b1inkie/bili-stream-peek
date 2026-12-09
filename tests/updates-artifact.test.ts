import { describe, expect, it } from 'vitest'
import { createHash } from 'node:crypto'
import { existsSync, readFileSync } from 'node:fs'
import { MAX_INSTALLER_BYTES, verifyReleaseEnvelope } from '../src/main/updates/manifest'

const manifestPath = 'release/updates/stable.json'
const settingsPath = 'build/update-settings.json'
const available = existsSync(manifestPath) && existsSync(settingsPath)
const settings = available ? JSON.parse(readFileSync(settingsPath, 'utf8')) : undefined
const signed = available && settings?.publicKey ? JSON.parse(readFileSync(manifestPath, 'utf8')) : undefined
const version = JSON.parse(readFileSync('package.json', 'utf8')).version
const artifactVersion = signed ? JSON.parse(Buffer.from(signed.payload, 'base64').toString('utf8')).version : undefined

/** 仅验证当前版本的本地构建；旧产物不能当作本次构建的验收证据。 */
describe.skipIf(!signed || artifactVersion !== version)('已构建安装包与签名清单一致性', () => {
  it('清单由当前公钥签名，且版本/名称/大小与构建产物字段自洽', () => {
    const manifest = verifyReleaseEnvelope(signed, settings.publicKey)
    expect(manifest.appId).toBe('local.bili.stream.peek')
    expect(manifest.channel).toBe('stable')
    expect(manifest.version).toBe(version)
    const file = manifest.files.find(item => item.arch === 'x64')!
    expect(file.name).toBe(`Bili-Stream-Peek-Setup-${version}-x64.exe`)
    expect(file.parts).toBeUndefined()
    expect(file.url).toBe(`https://github.com/b1inkie/bili-stream-peek/releases/download/v${version}/${file.name}`)
    expect(readFileSync(`release/${file.name}`).byteLength).toBe(file.size)
  })
  it('完整安装包与清单 sha512、MZ 头一致', () => {
    const file = verifyReleaseEnvelope(signed, settings.publicKey).files.find(item => item.arch === 'x64')!
    const buffer = readFileSync(`release/${file.name}`)
    expect(createHash('sha512').update(buffer).digest('base64')).toBe(file.sha512)
    expect(buffer.subarray(0, 2).toString('latin1')).toBe('MZ')
  })
  it('完整包在客户端大小上限内', () => {
    const manifest = verifyReleaseEnvelope(signed, settings.publicKey)
    for (const file of manifest.files) expect(file.size).toBeLessThanOrEqual(MAX_INSTALLER_BYTES)
  })
})
