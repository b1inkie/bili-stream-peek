import { describe, expect, it } from 'vitest'
import { createHash } from 'node:crypto'
import { existsSync, readFileSync } from 'node:fs'
import { verifyReleaseEnvelope } from '../src/main/updates/manifest'

const manifestPath = 'release/updates/stable.json'
const settingsPath = 'build/update-settings.json'
const available = existsSync(manifestPath) && existsSync(settingsPath)
const settings = available ? JSON.parse(readFileSync(settingsPath, 'utf8')) : undefined
const signed = available && settings?.publicKey ? JSON.parse(readFileSync(manifestPath, 'utf8')) : undefined

/** 有真实构建产物时校验；产物在 release/（gitignored），普通环境自动跳过。 */
describe.skipIf(!signed)('已构建安装包与签名清单一致性', () => {
  it('清单由当前公钥签名，且版本/名称/大小与构建产物字段自洽', () => {
    const manifest = verifyReleaseEnvelope(signed, settings.publicKey)
    expect(manifest.appId).toBe('local.bili.stream.peek')
    expect(manifest.channel).toBe('stable')
    const version = JSON.parse(readFileSync('package.json', 'utf8')).version
    expect(manifest.version).toBe(version)
    const file = manifest.files.find(item => item.arch === 'x64')!
    expect(file.name).toBe(`Bili-Stream-Peek-Setup-${version}-x64.exe`)
    const parts = file.parts ?? [{ url: file.url!, size: file.size }]
    expect(parts.reduce((sum, part) => sum + part.size, 0)).toBe(file.size)
    for (const [index, part] of parts.entries()) {
      const filename = decodeURIComponent(new URL(part.url).pathname.split('/').at(-1)!)
      if (file.parts) expect(filename).toBe(`${file.name}.part${index + 1}`)
      const local = `release/${filename}`
      if (existsSync(local)) expect(readFileSync(local).byteLength).toBe(part.size)
    }
  })
  it('分段文件按顺序拼接后与清单 sha512 完全一致', () => {
    const file = verifyReleaseEnvelope(signed, settings.publicKey).files.find(item => item.arch === 'x64')!
    if (!file.parts) return
    const buffer = Buffer.concat(file.parts.map(part => {
      const local = `release/${decodeURIComponent(new URL(part.url).pathname.split('/').at(-1)!)}`
      return existsSync(local) ? readFileSync(local) : Buffer.alloc(0)
    }))
    if (buffer.length !== file.size) return // 分段尚未全部生成时不做哈希断言
    expect(createHash('sha512').update(buffer).digest('base64')).toBe(file.sha512)
    expect(buffer.subarray(0, 2).toString('latin1')).toBe('MZ')
  })
  it('每段都低于 Gitee 单附件上限（100MiB）', () => {
    const manifest = verifyReleaseEnvelope(signed, settings.publicKey)
    for (const file of manifest.files) for (const part of file.parts ?? [{ size: file.size }]) expect(part.size).toBeLessThan(100 * 1024 * 1024)
  })
})
