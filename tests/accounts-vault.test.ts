import { afterEach, describe, expect, it } from 'vitest'
import { mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createCipheriv, createDecipheriv, randomBytes, randomUUID } from 'node:crypto'
import { AccountVault, type CredentialProtector } from '../src/main/accounts/vault'
import { type AccountDocument } from '../src/main/accounts/model'

const directories: string[] = []
afterEach(async () => { await Promise.all(directories.splice(0).map(directory => rm(directory, { recursive: true, force: true }))) })
async function fixture() {
  const directory = await mkdtemp(join(tmpdir(), 'peek-accounts-')); directories.push(directory)
  const file = join(directory, 'vault.json'), key = randomBytes(32)
  const protector: CredentialProtector = {
    available: () => true,
    encrypt: value => { const iv = randomBytes(12), cipher = createCipheriv('aes-256-gcm', key, iv); const bytes = Buffer.concat([cipher.update(value, 'utf8'), cipher.final()]); return Buffer.concat([iv, cipher.getAuthTag(), bytes]) },
    decrypt: value => { const decipher = createDecipheriv('aes-256-gcm', key, value.subarray(0, 12)); decipher.setAuthTag(value.subarray(12, 28)); return Buffer.concat([decipher.update(value.subarray(28)), decipher.final()]).toString('utf8') }
  }
  const id = randomUUID()
  const document: AccountDocument = { version: 1, activeId: id, accounts: [{ id, uid: '123', name: '测试用户', credentials: { cookies: [{ name: 'SESSDATA', value: 'very-private-session' }, { name: 'bili_jct', value: 'test-csrf' }, { name: 'DedeUserID', value: '123' }], refreshToken: 'very-private-refresh' }, updatedAt: Date.now() }] }
  return { directory, file, protector, document, vault: new AccountVault(file, protector) }
}
describe('账号加密持久化', () => {
  it('新文件为空，保存只有密文；新仓储重开恢复完整账号，无明文临时文件', async () => {
    const { directory, file, document, protector, vault } = await fixture()
    expect(await vault.load()).toEqual({ version: 1, accounts: [], activeId: null })
    await vault.save(document); await vault.flush()
    const saved = await readFile(file, 'utf8')
    for (const secret of ['SESSDATA', 'very-private-session', 'very-private-refresh', '测试用户']) expect(saved).not.toContain(secret)
    expect(JSON.parse(saved)).toMatchObject({ version: 1, encoding: 'safe-storage' })
    expect(await new AccountVault(file, protector).load()).toEqual(document)
    expect(await readdir(directory)).toEqual(['vault.json'])
  })
  it('加密不可用或加密失败拒绝明文降级，不覆盖已有文件', async () => {
    const { file, document, protector, vault } = await fixture()
    await vault.save(document)
    const original = await readFile(file, 'utf8')
    const unavailable = new AccountVault(file, { ...protector, available: () => false })
    await expect(unavailable.load()).rejects.toThrow('安全存储不可用')
    await expect(unavailable.save(document)).rejects.toThrow('未写入明文')
    const failed = new AccountVault(file, { ...protector, encrypt: () => { throw new Error('secret-data') } })
    await expect(failed.save(document)).rejects.toThrow('加密失败')
    expect(await readFile(file, 'utf8')).toBe(original)
  })
  it('错误系统密钥/损坏文件保留现场，不作为空账号覆盖', async () => {
    const { file, protector, document, vault } = await fixture()
    await vault.save(document)
    const original = await readFile(file, 'utf8')
    const locked = new AccountVault(file, { ...protector, decrypt: () => { throw new Error('SESSDATA=secret') } })
    await expect(locked.load()).rejects.toThrow('原文件已保留')
    expect(await readFile(file, 'utf8')).toBe(original)
    await writeFile(file, '{bad')
    await expect(vault.load()).rejects.toThrow('损坏')
    expect(await readFile(file, 'utf8')).toBe('{bad')
  })
  it('串行原子保存多账号选择/删除，以最后一次为准', async () => {
    const { file, protector, document, vault } = await fixture()
    await Promise.all([vault.save(document), vault.save({ version: 1, accounts: [], activeId: null })])
    expect(await new AccountVault(file, protector).load()).toEqual({ version: 1, accounts: [], activeId: null })
  })
})
