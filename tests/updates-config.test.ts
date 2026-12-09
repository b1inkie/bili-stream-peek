import { describe, expect, it } from 'vitest'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { generateKeyPairSync } from 'node:crypto'
import { readUpdateConfiguration } from '../src/main/updates/config'

const ed25519 = generateKeyPairSync('ed25519').publicKey.export({ type: 'spki', format: 'pem' }).toString()
async function resources(contents: unknown) {
  const directory = await mkdtemp(join(tmpdir(), 'peek-update-config-'))
  if (contents !== undefined) await writeFile(join(directory, 'update-settings.json'), typeof contents === 'string' ? contents : JSON.stringify(contents))
  return { directory, read: () => readUpdateConfiguration(directory), cleanup: () => rm(directory, { recursive: true, force: true }) }
}

describe('安装包更新配置', () => {
  it('缺少配置文件、非法JSON、错误类型或非Ed25519公钥都回退为禁用，而不是默认开启', async () => {
    for (const contents of [undefined, 'not json', { installation: 'portable', publicKey: ed25519 }, { installation: 'nsis' },
      { installation: 'nsis', publicKey: 'not a key' }, { installation: 'nsis', publicKey: generateKeyPairSync('rsa', { modulusLength: 2048 }).publicKey.export({ type: 'spki', format: 'pem' }) },
      { installation: 'nsis', publicKey: ed25519, extra: true }]) {
      const resourcesPath = await resources(contents)
      expect(await resourcesPath.read()).toEqual({ installed: false, publicKey: '' })
      await resourcesPath.cleanup()
    }
  })
  it('只有本安装格式且带有效Ed25519公钥时启用，公钥原样返回供清单验证', async () => {
    const resourcesPath = await resources({ installation: 'nsis', publicKey: ed25519 })
    expect(await resourcesPath.read()).toEqual({ installed: true, publicKey: ed25519 })
    await resourcesPath.cleanup()
  })
  it('仓库内的默认配置是空公钥，未完成发布准备前保持禁用', async () => {
    const configuration = JSON.parse(await (await import('node:fs/promises')).readFile('build/update-settings.json', 'utf8'))
    expect(configuration.installation).toBe('nsis')
    expect(typeof configuration.publicKey).toBe('string')
    const actual = await readUpdateConfiguration('build')
    expect(actual).toEqual({ installed: Boolean(configuration.publicKey.trim()), publicKey: configuration.publicKey })
  })
})
