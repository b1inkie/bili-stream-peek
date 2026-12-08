import type { DanmakuContent } from '../../shared/danmaku'

/** 仅在主进程内使用的只读消息源；没有Cookie、账号ID、token或任意网络能力。 */
export interface AccountDanmakuSource {
  subscribe(messages: (items: DanmakuContent[]) => void): () => void
}
export interface RoomDanmakuSources {
  getDanmakuSource(roomId: string): AccountDanmakuSource | undefined
  onDanmakuSourceChange(listener: (roomId: string) => void): () => void
}
