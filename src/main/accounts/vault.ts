import { mkdir, readFile, rename, writeFile, rm } from 'node:fs/promises'
import { dirname } from 'node:path'
import { randomUUID } from 'node:crypto'
import { accountDocumentSchema, emptyAccounts, AccountError, type AccountDocument } from './model'

export interface CredentialProtector {
  available(): boolean
  encrypt(value: string): Buffer
  decrypt(value: Buffer): string
}
/** 可复用仓储：只有已加密的整体文档写盘，safeStorage由Electron适配器注入。 */
export class AccountVault {
  private queue: Promise<void> = Promise.resolve()
  constructor(private file: string, private protector: CredentialProtector) {}
  available(): boolean { return this.protector.available() }
  async load(): Promise<AccountDocument> {
    let bytes: Buffer
    try { bytes = await readFile(this.file) }
    catch (error) { if ((error as NodeJS.ErrnoException).code === 'ENOENT') return emptyAccounts(); throw new AccountError('账号文件无法读取，原文件已保留') }
    if (!this.available()) throw new AccountError('系统安全存储不可用，无法读取已保存账号；未使用明文降级')
    try {
      const envelope = JSON.parse(bytes.toString('utf8'))
      if (envelope.version !== 1 || envelope.encoding !== 'safe-storage' || typeof envelope.data !== 'string' || bytes.length > 3_000_000) throw new Error()
      return accountDocumentSchema.parse(JSON.parse(this.protector.decrypt(Buffer.from(envelope.data, 'base64'))))
    } catch { throw new AccountError('账号文件无法解密或已损坏，原文件已保留；请勿直接删除以免丢失登录') }
  }
  save(input: AccountDocument): Promise<void> {
    const document = accountDocumentSchema.parse(input)
    const operation = this.queue.catch(() => {}).then(async () => {
      if (!this.available()) throw new AccountError('系统安全存储不可用，无法安全保存登录；未写入明文')
      let encrypted: Buffer
      try { encrypted = this.protector.encrypt(JSON.stringify(document)) } catch { throw new AccountError('登录加密失败，未保存明文') }
      const temp = `${this.file}.${randomUUID()}.tmp`
      try {
        await mkdir(dirname(this.file), { recursive: true })
        await writeFile(temp, JSON.stringify({ version: 1, encoding: 'safe-storage', data: encrypted.toString('base64') }), { mode: 0o600 })
        await rename(temp, this.file)
      } catch { throw new AccountError('账号保存失败，原文件未被覆盖，请检查磁盘权限后重试') }
      finally { await rm(temp, { force: true }).catch(() => {}) }
    })
    this.queue = operation
    return operation
  }
  async flush(): Promise<void> { await this.queue }
}
