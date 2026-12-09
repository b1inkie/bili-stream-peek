import { z } from 'zod'
import type { RoomInput, RoomLookup } from './room-input'
import { MIN_TILE_HEIGHT, MIN_TILE_WIDTH } from './tile-geometry'
import type { LiveState, RoomLiveStatus } from './live-status'
import { shortcutSettingsSchema } from './shortcuts'
import type { RoomAddressRequest } from './room-address'
import { arrangementGapSchema } from './arrangement'
import type { AccountsAPI } from './accounts'
import type { RoomEntryAPI } from './room-entry'
import type { DanmakuAPI } from './danmaku'
import { commentPreferencesSchema, danmakuStyleSchema } from './danmaku-preferences'
import type { DanmakuSendAPI } from './danmaku-send'
import type { AudienceAPI } from './audience'
import type { UpdatesAPI } from './updates'

export const MAX_ROOMS = 24
export const roomIdSchema = z.string().trim().regex(/^[1-9]\d{0,11}$/, '请输入有效的直播间 ID（纯数字）')
export const qualityPreferenceSchema = z.enum(['preview', 'high'])
export type QualityPreference = z.infer<typeof qualityPreferenceSchema>
export const qualityQnSchema = z.number().int().min(1).max(1000000)
// preview/high 兼容旧布局及首次播放策略；数字是用户从实际可用档位中选择的 qn。
export const qualitySchema = z.union([qualityPreferenceSchema, qualityQnSchema])
export type Quality = z.infer<typeof qualitySchema>
export interface QualityLevel { qn: number; label: string }
export const roomTileSchema = z.object({
  id: roomIdSchema,
  title: z.string().max(512).optional(), anchor: z.string().max(256).optional(),
  cardClosed: z.boolean().optional(),
  danmakuEnabled: z.boolean().optional(),
  commentPreferences: commentPreferencesSchema.optional(),
  x: z.number().finite().min(0).max(30000), y: z.number().finite().min(0).max(30000),
  width: z.number().finite().min(MIN_TILE_WIDTH).max(4000), height: z.number().finite().min(MIN_TILE_HEIGHT).max(3000),
  muted: z.boolean(), volume: z.number().min(0).max(1), quality: qualitySchema
})
export const pauseStateSchema = z.record(roomIdSchema, z.boolean()).refine(value => Object.keys(value).length <= MAX_ROOMS)
export const workspaceSchema = z.object({ version: z.literal(1), rooms: z.array(roomTileSchema).max(MAX_ROOMS), paused: pauseStateSchema.optional(), controlsOnFocus: z.boolean().optional(), shortcuts: shortcutSettingsSchema.optional(), avoidOverlap: z.boolean().optional(), arrangementGap: arrangementGapSchema.optional(), danmakuStyle: danmakuStyleSchema.optional(), defaultQuality: qualityPreferenceSchema.optional(), sidebarOpen: z.boolean().optional() })
export type RoomTile = z.infer<typeof roomTileSchema>
export type Workspace = z.infer<typeof workspaceSchema>
export const emptyWorkspace = (): Workspace => ({ version: 1, rooms: [] })
export type Result<T> = { ok: true; data: T } | { ok: false; error: string; liveState?: LiveState }
export interface StreamInfo {
  token: string
  url: string
  roomId: string
  title: string
  anchor: string
  quality: string
  currentQn: number
  availableQualities: QualityLevel[]
}
export interface PeekAPI {
  accounts: AccountsAPI
  roomEntry: RoomEntryAPI
  danmaku: DanmakuAPI
  danmakuSend: DanmakuSendAPI
  audience: AudienceAPI
  loadWorkspace(): Promise<Result<Workspace>>
  updates: UpdatesAPI
  openAuthorBilibili(): Promise<Result<null>>
  saveWorkspace(workspace: Workspace): Promise<Result<null>>
  lookupRoom(input: RoomInput): Promise<Result<RoomLookup>>
  checkRoomStatus(roomId: string): Promise<Result<RoomLiveStatus>>
  copyRoomAddress(input: RoomAddressRequest): Promise<Result<null>>
  resolveRoom(roomId: string, quality: Quality): Promise<Result<StreamInfo>>
  releaseStream(token: string): Promise<void>
  windowAction(action: 'minimize' | 'maximize' | 'close'): Promise<void>
}
