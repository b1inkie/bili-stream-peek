import type { Result } from './contracts'

export type UpdatePhase = 'disabled' | 'idle' | 'checking' | 'latest' | 'available' | 'downloading' | 'verifying' | 'ready' | 'installing' | 'error'
export interface UpdateState {
  phase: UpdatePhase; currentVersion: string; latestVersion?: string; notes?: string; publishedAt?: string;
  checkedAt?: number; progress?: number; transferred?: number; total?: number; error?: string; reason?: string;
  source: 'GitHub'; hasUpdate: boolean
}
/** 更新源、下载路径、签名与安装命令都由主进程固定，不接受renderer任意参数。 */
export interface UpdatesAPI {
  status(): Promise<Result<UpdateState>>
  check(): Promise<Result<UpdateState>>
  download(): Promise<Result<UpdateState>>
  cancel(): Promise<Result<UpdateState>>
  install(): Promise<Result<UpdateState>>
  /** 主进程推送状态变化；返回取消订阅函数。 */
  onChange(listener: (state: UpdateState) => void): () => void
}
export function hasUpdateBadge(state: UpdateState): boolean { return state.hasUpdate && state.phase !== 'disabled' }

export function updateProgress(state: UpdateState): string {
  if (state.phase !== 'downloading' && state.phase !== 'verifying') return ''
  if (state.progress === undefined) return '准备下载…'
  const size = (bytes?: number) => typeof bytes === 'number' ? (bytes / 1048576).toFixed(1) : null
  const transferred = size(state.transferred), total = size(state.total)
  return transferred && total ? `${state.progress}% · ${transferred}/${total} MB` : `${state.progress}%`
}
export function updateSummary(state: UpdateState): string {
  switch (state.phase) {
    case 'disabled': return state.reason || '当前版本不支持应用内更新'
    case 'checking': return '正在检查更新…'
    case 'latest': return '已是最新版本'
    case 'available': return `发现新版本 ${state.latestVersion ?? ''}`.trim()
    case 'downloading': return `正在下载更新 ${updateProgress(state)}`.trim()
    case 'verifying': return '正在校验更新包…'
    case 'ready': return '更新已校验，可重启安装'
    case 'installing': return '正在启动安装程序…'
    case 'error': return state.error || '更新操作失败'
    default: return '可检查是否有新版本'
  }
}
export const initialUpdateState = (version: string): UpdateState => ({ phase: 'idle', currentVersion: version, source: 'GitHub', hasUpdate: false })
