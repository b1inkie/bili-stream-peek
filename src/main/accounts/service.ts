import { randomUUID } from 'node:crypto'
import type { AccountList, AccountState, AccountSummary, LoginProgress, LoginTicket } from '../../shared/accounts'
import { accountIdSchema, loginIdSchema } from '../../shared/accounts'
import { AccountError, SessionExpiredError, cookieValue, requireCredentials, type AccountDocument, type Credentials, type StoredAccount } from './model'
import type { AccountProvider } from './provider'
import type { AccountVault } from './vault'

interface Challenge {
  id: string; key: string; expiresAt: number; controller: AbortController
  state: 'waiting' | 'scanned' | 'expired'; nextPoll: number
  credentials?: Credentials; result?: AccountSummary; pending?: Promise<LoginProgress>
}
export interface QrEncoder { (content: string): Promise<string> }

/** 多账号用例层不依赖Electron/React；凭据永不进入返回给UI的DTO。 */
export class AccountService {
  private document?: AccountDocument
  private loading?: Promise<void>
  private queue: Promise<void> = Promise.resolve()
  private states = new Map<string, { state: AccountState; checkedAt?: number }>()
  private challenges = new Map<string, Challenge>()
  private requests = new Set<AbortController>()
  private loginGeneration = 0
  private closed = false
  constructor(private vault: AccountVault, private provider: AccountProvider, private encodeQr: QrEncoder, private now = Date.now) {}
  private async ready(): Promise<void> {
    if (this.closed) throw new AccountError('账号模块已关闭')
    if (!this.loading) this.loading = this.vault.load().then(document => { this.document = document }).catch(error => { this.loading = undefined; throw error })
    await this.loading
  }
  private summary(account: StoredAccount): AccountSummary {
    const status = this.states.get(account.id)
    return { id: account.id, uid: account.uid, name: account.name, updatedAt: account.updatedAt, state: status?.state || 'saved', ...(status?.checkedAt ? { checkedAt: status.checkedAt } : {}) }
  }
  private snapshot(): AccountList {
    return { accounts: this.document!.accounts.map(account => this.summary(account)), activeId: this.document!.activeId, secureStorage: this.vault.available(), autoEnterDefault: this.document!.autoEnterDefault ?? false }
  }
  private mutate(operation: (current: AccountDocument) => AccountDocument | Promise<AccountDocument>): Promise<void> {
    const next = this.queue.catch(() => {}).then(async () => {
      await this.ready()
      const updated = await operation(this.document!)
      await this.vault.save(updated)
      this.document = updated
    })
    this.queue = next
    return next
  }
  async list(): Promise<AccountList> { await this.ready(); await this.queue.catch(() => {}); return this.snapshot() }
  async startLogin(): Promise<LoginTicket> {
    await this.ready()
    if (!this.vault.available()) throw new AccountError('系统安全存储不可用，无法安全保存登录；请先恢复系统加密服务')
    const generation = ++this.loginGeneration
    this.challenges.forEach(challenge => challenge.controller.abort()); this.challenges.clear()
    const controller = new AbortController(); this.requests.add(controller)
    try {
      const challenge = await this.provider.generate(controller.signal)
      const image = await this.encodeQr(challenge.url)
      if (this.closed || generation !== this.loginGeneration || controller.signal.aborted) throw new AccountError('登录操作已取消')
      if (!/^data:image\/png;base64,[a-zA-Z0-9+/=]+$/.test(image) || image.length > 1_000_000) throw new AccountError('二维码生成失败，请重试')
      const id = randomUUID(), expiresAt = this.now() + 180000
      this.challenges.set(id, { id, key: challenge.key, expiresAt, controller, state: 'waiting', nextPoll: 0 })
      return { id, image, expiresAt }
    } finally { this.requests.delete(controller) }
  }
  async pollLogin(id: string): Promise<LoginProgress> {
    loginIdSchema.parse(id)
    await this.ready()
    const challenge = this.challenges.get(id)
    if (!challenge || challenge.controller.signal.aborted) return { state: 'cancelled' }
    if (challenge.result) return { state: 'success', account: challenge.result }
    if (challenge.state === 'expired') return { state: 'expired' }
    if (challenge.pending) return challenge.pending
    if (this.now() > challenge.expiresAt && !challenge.credentials) { challenge.state = 'expired'; return { state: 'expired' } }
    if (this.now() < challenge.nextPoll) return { state: challenge.state }
    challenge.nextPoll = this.now() + 1200
    challenge.pending = this.finishPoll(challenge).finally(() => { challenge.pending = undefined })
    return challenge.pending
  }
  private async finishPoll(challenge: Challenge): Promise<LoginProgress> {
    const cancelled = () => this.closed || challenge.controller.signal.aborted || this.challenges.get(challenge.id) !== challenge
    if (!challenge.credentials) {
      const result = await this.provider.poll(challenge.key, challenge.controller.signal)
      if (cancelled()) return { state: 'cancelled' }
      if (result.state !== 'success') { challenge.state = result.state; return { state: result.state } }
      challenge.credentials = requireCredentials(result.credentials)
    }
    // 成功只返回一次的凭据留在主进程内存；身份查询/保存失败可重试，不重新消费扫码票据。
    const credentials = challenge.credentials
    const identity = await this.provider.identity(credentials, challenge.controller.signal)
    if (cancelled()) return { state: 'cancelled' }
    if (identity.uid !== cookieValue(credentials, 'DedeUserID')) throw new AccountError('登录身份不匹配，请重新扫码')
    let saved!: StoredAccount
    await this.mutate(current => {
      if (cancelled()) throw new AccountError('登录操作已取消')
      const existing = current.accounts.find(account => account.uid === identity.uid)
      if (!existing && current.accounts.length >= 20) throw new AccountError('最多保存20个账号，请先移除不需要的账号')
      saved = { id: existing?.id || randomUUID(), uid: identity.uid, name: identity.name, credentials, updatedAt: this.now() }
      const accounts = existing ? current.accounts.map(account => account.id === existing.id ? saved : account) : [...current.accounts, saved]
      return { ...current, accounts, activeId: current.activeId || saved.id }
    })
    this.states.set(saved.id, { state: 'valid', checkedAt: this.now() })
    challenge.result = this.summary(saved)
    challenge.credentials = undefined; challenge.key = ''
    return { state: 'success', account: challenge.result }
  }
  async cancelLogin(id: string): Promise<null> {
    loginIdSchema.parse(id)
    const challenge = this.challenges.get(id)
    challenge?.controller.abort(); this.challenges.delete(id)
    return null
  }
  async select(id: string): Promise<AccountList> {
    accountIdSchema.parse(id)
    await this.mutate(current => {
      if (!current.accounts.some(account => account.id === id)) throw new AccountError('账号已不存在，请刷新列表')
      return { ...current, activeId: id }
    })
    return this.snapshot()
  }
  async remove(id: string): Promise<AccountList> {
    accountIdSchema.parse(id)
    await this.mutate(current => {
      if (!current.accounts.some(account => account.id === id)) throw new AccountError('账号已不存在，请刷新列表')
      const accounts = current.accounts.filter(account => account.id !== id)
      return { ...current, accounts, activeId: current.activeId === id ? accounts[0]?.id || null : current.activeId }
    })
    this.states.delete(id)
    return this.snapshot()
  }
  async validate(id: string): Promise<AccountList> {
    accountIdSchema.parse(id)
    await this.ready(); await this.queue.catch(() => {})
    const account = this.document!.accounts.find(account => account.id === id)
    if (!account) throw new AccountError('账号已不存在，请刷新列表')
    if (this.requests.size >= 4) throw new AccountError('正在验证其他账号，请稍后再试')
    const controller = new AbortController(); this.requests.add(controller)
    try {
      const identity = await this.provider.identity(account.credentials, controller.signal)
      if (identity.uid !== account.uid) throw new AccountError('账号身份不匹配，已保存登录未变')
      if (this.document!.accounts.find(item => item.id === id)?.credentials !== account.credentials) return this.snapshot()
      if (identity.name !== account.name) await this.mutate(current => ({ ...current, accounts: current.accounts.map(item => item.id === id && item.credentials === account.credentials ? { ...item, name: identity.name } : item) }))
      this.states.set(id, { state: 'valid', checkedAt: this.now() })
    } catch (error) {
      // 网络失败不是登出，不删除保存的登录。账号确实失效才要求重新扫码。
      if (this.document!.accounts.find(item => item.id === id)?.credentials === account.credentials) this.states.set(id, { state: error instanceof SessionExpiredError ? 'expired' : 'unknown', checkedAt: this.now() })
      if (!(error instanceof SessionExpiredError)) throw error
    } finally { this.requests.delete(controller) }
    return this.snapshot()
  }
  async setAutoEnterDefault(value: boolean): Promise<AccountList> {
    if (typeof value !== 'boolean') throw new AccountError('账号设置无效')
    await this.mutate(current => ({ ...current, autoEnterDefault: value }))
    return this.snapshot()
  }
  /** 仅供主进程固定进房适配器调用，绝不注册为IPC或返回给renderer。 */
  async roomIdentity(id: string, signal: AbortSignal): Promise<{ account: AccountSummary; credentials: Credentials; isCurrent: () => boolean }> {
    accountIdSchema.parse(id)
    await this.ready(); await this.queue.catch(() => {})
    const account = this.document!.accounts.find(item => item.id === id)
    if (!account) throw new AccountError('账号已不存在，请重新选择')
    if (this.states.get(id)?.state === 'expired') throw new SessionExpiredError('账号登录已失效，请重新扫码')
    const controller = new AbortController(); this.requests.add(controller)
    try {
      const identity = await this.provider.identity(account.credentials, AbortSignal.any([signal, controller.signal]))
      if (identity.uid !== account.uid) throw new AccountError('账号身份不匹配，请重新扫码')
      const isCurrent = () => !this.closed && this.states.get(id)?.state !== 'expired' && this.document?.accounts.find(item => item.id === id)?.credentials === account.credentials
      if (signal.aborted || !isCurrent()) throw new AccountError('进房已取消或账号已变更')
      this.states.set(id, { state: 'valid', checkedAt: this.now() })
      return { account: this.summary(account), credentials: account.credentials, isCurrent }
    } catch (error) {
      if (error instanceof SessionExpiredError) this.states.set(id, { state: 'expired', checkedAt: this.now() })
      throw error
    } finally { this.requests.delete(controller) }
  }
  dispose(): void {
    this.closed = true; this.loginGeneration++
    this.requests.forEach(controller => controller.abort())
    this.challenges.forEach(challenge => challenge.controller.abort()); this.challenges.clear()
  }
  async flush(): Promise<void> { await this.queue.catch(() => {}); await this.vault.flush() }
}
