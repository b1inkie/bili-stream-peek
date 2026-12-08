// 界面内的显式进房请求复用现有账号选择流程；不与主进程通信、不自动提交弹幕。
const listeners = new Map<string, Set<() => void>>()
export function requestRoomEntry(roomId: string): void { listeners.get(roomId)?.forEach(listener => listener()) }
export function onRoomEntryRequest(roomId: string, listener: () => void): () => void {
  const room = listeners.get(roomId) ?? new Set<() => void>()
  room.add(listener); listeners.set(roomId, room)
  return () => { room.delete(listener); if (!room.size) listeners.delete(roomId) }
}
