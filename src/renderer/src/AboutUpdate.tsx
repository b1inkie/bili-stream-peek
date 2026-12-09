import { Download, RefreshCw, RotateCcw, X } from 'lucide-react'
import { updateProgress, updateSummary, type UpdateState } from '../../shared/updates'
import { Button } from './ui'

/** 纯展示组件；下载与安装都必须由用户显式点击，不在这里自动触发。 */
export function AboutUpdate({ state, confirming, onCheck, onDownload, onCancel, onRequestInstall, onConfirmInstall, onCancelConfirm }: {
  state: UpdateState; confirming: boolean
  onCheck: () => void; onDownload: () => void; onCancel: () => void
  onRequestInstall: () => void; onConfirmInstall: () => void; onCancelConfirm: () => void
}) {
  const busy = state.phase === 'checking' || state.phase === 'downloading' || state.phase === 'verifying' || state.phase === 'installing'
  const progress = updateProgress(state)
  return <section className="about-update" aria-labelledby="about-update-title">
    <div className="about-update-heading">
      <h3 id="about-update-title">软件更新</h3>
      <span className={`update-status is-${state.phase}`} role="status">{updateSummary(state)}</span>
    </div>
    <dl className="about-update-versions">
      <div><dt>当前版本</dt><dd>{state.currentVersion}</dd></div>
      {state.latestVersion && <div><dt>最新版本</dt><dd>{state.latestVersion}</dd></div>}
      <div><dt>下载源</dt><dd>{state.source}</dd></div>
    </dl>
    {state.phase === 'downloading' && <div className="update-progress" role="progressbar" aria-label="更新下载进度" aria-valuemin={0} aria-valuemax={100} aria-valuenow={state.progress ?? 0}>
      <span style={{ width: `${state.progress ?? 0}%` }} /><em>{progress}</em>
    </div>}
    {state.notes && (state.phase === 'available' || state.phase === 'ready' || state.phase === 'downloading') && <p className="update-notes">{state.notes}</p>}
    {state.phase === 'error' && <p className="update-error" role="alert">{state.error || '更新操作失败，请稍后重试'}</p>}
    {state.phase === 'ready' && !confirming && <p className="update-hint">安装会先停止直播与账号会话，等待本地数据保存后重启软件，不会自动恢复播放。</p>}
    {state.phase === 'disabled' && <p className="update-hint">{state.reason || '当前版本不支持应用内更新'}</p>}
    <div className="about-update-actions">
      {confirming ? <>
        <span className="update-confirm-text">确认重启并安装更新？</span>
        <Button className="button secondary" onClick={onCancelConfirm}>取消</Button>
        <Button className="button" onClick={onConfirmInstall}>确认重启并更新</Button>
      </> : <>
        <Button className="button secondary" disabled={busy || state.phase === 'ready' || state.phase === 'disabled'} onClick={onCheck}><RefreshCw size={14} />检查更新</Button>
        {state.phase === 'available' && <Button className="button" onClick={onDownload}><Download size={14} />下载更新</Button>}
        {(state.phase === 'downloading' || state.phase === 'verifying') && <Button className="button secondary" onClick={onCancel}><X size={14} />取消下载</Button>}
        {state.phase === 'ready' && <Button className="button" onClick={onRequestInstall}><RotateCcw size={14} />重启并更新</Button>}
      </>}
    </div>
  </section>
}
