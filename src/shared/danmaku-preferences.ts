import { z } from 'zod'

export const danmakuStyleSchema = z.enum(['overlay', 'comments'])
export type DanmakuStyle = z.infer<typeof danmakuStyleSchema>
export const commentPreferencesSchema = z.object({
  pinned: z.boolean().default(false),
  placement: z.enum(['outside', 'inside']).default('outside'),
  hideAfter: z.number().int().min(1).max(60).default(15),
  opacity: z.number().int().min(0).max(100).default(85),
  fontSize: z.number().int().min(10).max(28).default(14)
})
export type CommentPreferences = z.infer<typeof commentPreferencesSchema>
export const defaultCommentPreferences: Readonly<CommentPreferences> = Object.freeze(commentPreferencesSchema.parse({}))
export const COMMENT_PANEL_WIDTH = 280
export const COMMENT_PANEL_GAP = 8
export function resolveCommentPreferences(value?: Partial<CommentPreferences>): CommentPreferences {
  const parsed = commentPreferencesSchema.safeParse(value ?? {})
  return parsed.success ? parsed.data : { ...defaultCommentPreferences }
}
