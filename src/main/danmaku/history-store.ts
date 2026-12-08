import { mkdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { randomUUID } from 'node:crypto'
import { z } from 'zod'
import { DANMAKU_HISTORY_LIMIT, type DanmakuMessage } from '../../shared/danmaku'
import { roomIdSchema } from '../../shared/contracts'
import { danmakuEmoteSchema } from '../../shared/danmaku-emote'

const messageSchema = z.object({
  id: z.number().int().positive().max(Number.MAX_SAFE_INTEGER), text: z.string().max(400),
  color: z.string().regex(/^#[a-fA-F0-9]{6}$/), username: z.string().max(128).optional(),
  receivedAt: z.number().int().nonnegative().max(8640000000000000), sentAt: z.number().int().nonnegative().max(8640000000000000).optional(),
  emotes: danmakuEmoteSchema.array().max(8).optional().catch(undefined)
})
const documentSchema = z.object({
  version: z.literal(1), roomId: roomIdSchema, day: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  sequence: z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER), messages: z.array(messageSchema).max(DANMAKU_HISTORY_LIMIT)
}).superRefine((value, context) => {
  let previous = 0
  for (const message of value.messages) {
    if (message.id <= previous || message.id > value.sequence) { context.addIssue({ code: 'custom', message: '弹幕记录顺序无效' }); return }
    previous = message.id
  }
})
export interface StoredDanmakuHistory { version: 1; roomId: string; day: string; sequence: number; messages: DanmakuMessage[] }
export interface DanmakuHistoryRepository {
  load(roomId: string): Promise<StoredDanmakuHistory | undefined>
  save(document: StoredDanmakuHistory): Promise<void>
  flush(): Promise<void>
}
/** 每个逻辑实例自己的userData下分房间原子保存，仅存白名单弹幕字段，不存账号/凭据/原始包。 */
export class FileDanmakuHistoryStore implements DanmakuHistoryRepository {
  private queue: Promise<void> = Promise.resolve()
  constructor(private directory: string) {}
  private file(roomId: string): string { return join(this.directory, `${roomIdSchema.parse(roomId)}.json`) }
  async load(roomId: string): Promise<StoredDanmakuHistory | undefined> {
    const file = this.file(roomId)
    try {
      if ((await stat(file)).size > 64 * 1024 * 1024) throw new Error('too large')
      const document = documentSchema.parse(JSON.parse(await readFile(file, 'utf8')))
      if (document.roomId !== roomId) throw new Error('room mismatch')
      return document
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return undefined
      throw new Error('本地弹幕历史无法读取，原文件已保留，未覆盖')
    }
  }
  save(input: StoredDanmakuHistory): Promise<void> {
    const document = documentSchema.parse(input), file = this.file(document.roomId)
    const serialized = JSON.stringify(document)
    if (Buffer.byteLength(serialized, 'utf8') > 64 * 1024 * 1024) return Promise.reject(new Error('弹幕历史文件超过安全大小，原文件已保留'))
    const operation = this.queue.catch(() => {}).then(async () => {
      const temporary = `${file}.${randomUUID()}.tmp`
      try {
        await mkdir(this.directory, { recursive: true })
        await writeFile(temporary, serialized, { encoding: 'utf8', mode: 0o600 })
        await rename(temporary, file)
      } catch { throw new Error('本地弹幕历史保存失败，请检查磁盘空间和目录权限') }
      finally { await rm(temporary, { force: true }).catch(() => {}) }
    })
    this.queue = operation
    return operation
  }
  async flush(): Promise<void> { await this.queue }
}
