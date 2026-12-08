import { z } from 'zod'

export const accountIdSchema = z.string().uuid()
export const loginIdSchema = z.string().uuid()
export type AccountState = 'saved' | 'valid' | 'expired' | 'unknown'
export interface AccountSummary {
  id: string; uid: string; name: string; state: AccountState; updatedAt: number; checkedAt?: number
}
export interface AccountList { accounts: AccountSummary[]; activeId: string | null; secureStorage: boolean; autoEnterDefault?: boolean }
export interface LoginTicket { id: string; image: string; expiresAt: number }
export type LoginProgress = { state: 'waiting' | 'scanned' | 'expired' | 'cancelled' } | { state: 'success'; account: AccountSummary }
export interface AccountsAPI {
  list(): Promise<AccountResult<AccountList>>
  startLogin(): Promise<AccountResult<LoginTicket>>
  pollLogin(id: string): Promise<AccountResult<LoginProgress>>
  cancelLogin(id: string): Promise<AccountResult<null>>
  select(id: string): Promise<AccountResult<AccountList>>
  remove(id: string): Promise<AccountResult<AccountList>>
  validate(id: string): Promise<AccountResult<AccountList>>
  setAutoEnterDefault(value: boolean): Promise<AccountResult<AccountList>>
}
export type AccountResult<T> = { ok: true; data: T } | { ok: false; error: string }
