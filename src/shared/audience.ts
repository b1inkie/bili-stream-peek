import type { Result } from './contracts'

export const AUDIENCE_LIMIT = 100
export interface AudienceMedal {
  name: string; level: number | null; targetUid: string | null; lit: boolean | null; intimacy: string | null
}
export interface AudienceMember {
  rank: number; nickname: string; uid: string | null; score: string | null;
  wealthLevel: number | null; medal: AudienceMedal | null; guardLevel: number | null; guardExpiry: string | null;
  officialTitle: string | null; hasHeadFrame: boolean; mystery: boolean
}
export interface AudienceSnapshot {
  roomId: string; anchorUid: string; total: number | null; members: AudienceMember[]; fetchedAt: number
}
/** 显式匿名快照。renderer只传房间号，不能指定账号、接口、排序或分页。 */
export interface AudienceAPI { list(roomId: string): Promise<Result<AudienceSnapshot>> }
export function formatAudienceScore(value: string | null): string {
  return value === null ? '—' : /^\d+$/.test(value) ? value.replace(/\B(?=(\d{3})+(?!\d))/g, ',') : value
}
