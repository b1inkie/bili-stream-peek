import { z } from 'zod'

const cookieNames = ['SESSDATA', 'bili_jct', 'DedeUserID', 'DedeUserID__ckMd5', 'sid'] as const
export const cookieSchema = z.object({ name: z.enum(cookieNames), value: z.string().min(1).max(8192).regex(/^[^\x00-\x20\x7f;,]+$/), expiresAt: z.number().finite().positive().optional() })
export type AuthCookie = z.infer<typeof cookieSchema>
export const credentialsSchema = z.object({ cookies: z.array(cookieSchema).max(12), refreshToken: z.string().max(8192) }).refine(value => new Set(value.cookies.map(cookie => cookie.name)).size === value.cookies.length, 'Cookie名称重复')
export type Credentials = z.infer<typeof credentialsSchema>
export const storedAccountSchema = z.object({ id: z.string().uuid(), uid: z.string().regex(/^[1-9]\d{0,18}$/), name: z.string().min(1).max(100), credentials: credentialsSchema, updatedAt: z.number().finite() })
export type StoredAccount = z.infer<typeof storedAccountSchema>
export const accountDocumentSchema = z.object({ version: z.literal(1), accounts: z.array(storedAccountSchema).max(20), activeId: z.string().uuid().nullable(), autoEnterDefault: z.boolean().optional() }).superRefine((value, ctx) => {
  if (new Set(value.accounts.map(a => a.id)).size !== value.accounts.length || new Set(value.accounts.map(a => a.uid)).size !== value.accounts.length) ctx.addIssue({ code: 'custom', message: '账号重复' })
  if (value.activeId && !value.accounts.some(a => a.id === value.activeId)) ctx.addIssue({ code: 'custom', message: '默认账号不存在' })
})
export type AccountDocument = z.infer<typeof accountDocumentSchema>
export const emptyAccounts = (): AccountDocument => ({ version: 1, accounts: [], activeId: null })
export class AccountError extends Error {}
export class SessionExpiredError extends AccountError {}
export function cookieHeader(credentials: Credentials, now = Date.now()): string {
  return credentials.cookies.filter(c => !c.expiresAt || c.expiresAt > now).map(c => `${c.name}=${c.value}`).join('; ')
}
export function cookieValue(credentials: Credentials, name: string): string {
  return credentials.cookies.find(c => c.name === name)?.value || ''
}
export function requireCredentials(credentials: Credentials): Credentials {
  const checked = credentialsSchema.parse(credentials)
  if (!cookieValue(checked, 'SESSDATA') || !cookieValue(checked, 'bili_jct') || !/^[1-9]\d{0,18}$/.test(cookieValue(checked, 'DedeUserID'))) throw new AccountError('登录结果缺少必要凭据，请重新扫码')
  return checked
}
