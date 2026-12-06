import { z } from 'zod'

export const arrangementGapSchema = z.union([z.literal(0), z.literal(8), z.literal(20)])
export type ArrangementGap = z.infer<typeof arrangementGapSchema>
export const arrangementOptions: { gap: ArrangementGap; label: string }[] = [
  { gap: 0, label: '无缝贴合' },
  { gap: 8, label: '紧凑间距' },
  { gap: 20, label: '宽松间距' }
]
