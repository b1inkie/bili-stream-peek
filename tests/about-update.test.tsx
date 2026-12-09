import { describe, expect, it, vi } from 'vitest'
import type { ReactElement } from 'react'
import { AboutUpdate } from '../src/renderer/src/AboutUpdate'
import { Button } from '../src/renderer/src/ui'
import { hasUpdateBadge, initialUpdateState, updateProgress, updateSummary, type UpdateState } from '../src/shared/updates'

type Element = ReactElement<any>
const nodes = (element: any): Element[] => element && typeof element === 'object'
  ? [element, ...[element.props.children].flat(Infinity).filter(child => child && typeof child === 'object').flatMap(nodes)]
  : []
const text = (element: any): string => typeof element === 'string' || typeof element === 'number' ? String(element)
  : element && typeof element === 'object' ? [element.props.children].flat(Infinity).map(text).join('') : ''
const base: UpdateState = { ...initialUpdateState('0.1.0'), phase: 'available', latestVersion: '0.2.0', notes: '修复若干问题', hasUpdate: true }
const noop = () => {}

function render(state: UpdateState, confirming = false, handlers: Partial<Record<string, () => void>> = {}) {
  const tree = AboutUpdate({ state, confirming, onCheck: noop, onDownload: noop, onCancel: noop, onRequestInstall: noop, onConfirmInstall: noop, onCancelConfirm: noop, ...handlers }) as Element
  const elements = nodes(tree)
  return { tree: tree.props, elements, buttons: elements.filter(element => element.type === Button).map(element => ({ label: text(element), props: element.props })) }
}

describe('关于页的更新区域', () => {
  it('展示当前/最新版本与下载源，发现新版时只提供“下载更新”，不自动开始', () => {
    const download = vi.fn(), check = vi.fn()
    const view = render(base, false, { onDownload: download, onCheck: check })
    expect(text(view.elements.find(element => String(element.props.className).startsWith('update-status')))).toBe('发现新版本 0.2.0')
    expect(text(view.elements.find(element => element.props.className === 'update-notes'))).toBe('修复若干问题')
    const versions = view.elements.find(element => element.props.className === 'about-update-versions')!
    expect(text(versions)).toContain('0.1.0'); expect(text(versions)).toContain('0.2.0'); expect(text(versions)).toContain('GitHub')
    view.buttons.find(button => button.label.includes('下载更新'))!.props.onClick()
    expect(download).toHaveBeenCalledTimes(1)
    expect(check).not.toHaveBeenCalled()
  })
  it('下载中有进度条与取消，校验中仍显示进行状态；ready前不提供安装', () => {
    const download = render({ ...base, phase: 'downloading', progress: 42, transferred: 840, total: 2000 })
    const progress = download.elements.find(element => element.props.className === 'update-progress')!
    expect(progress.props).toMatchObject({ role: 'progressbar', 'aria-valuenow': 42, 'aria-valuemin': 0, 'aria-valuemax': 100 })
    expect(progress.props.children[0].props.style).toEqual({ width: '42%' })
    expect(download.buttons.map(button => button.label)).toEqual(['检查更新', '取消下载'])
    expect(download.buttons[0].props.disabled).toBe(true)
    const verifying = render({ ...base, phase: 'verifying', progress: 100 })
    expect(verifying.elements.find(element => String(element.props.className).startsWith('update-status'))!.props.children).toContain('校验')
    expect(verifying.buttons.some(button => button.label.includes('重启'))).toBe(false)
  })
  it('下载完成后需要二次确认才重启；确认与取消各自回调，说明不会自动恢复播放', () => {
    const request = vi.fn(), confirm = vi.fn(), cancelConfirm = vi.fn()
    const view = render({ ...base, phase: 'ready', progress: 100 }, false, { onRequestInstall: request, onConfirmInstall: confirm, onCancelConfirm: cancelConfirm })
    expect(view.buttons.map(button => button.label)).toContain('重启并更新')
    expect(text(view.elements.find(element => element.props.className === 'update-hint'))).toContain('不会自动恢复播放')
    view.buttons.find(button => button.label.includes('重启并更新'))!.props.onClick()
    expect(request).toHaveBeenCalledTimes(1); expect(confirm).not.toHaveBeenCalled()
    const confirming = render({ ...base, phase: 'ready' }, true, { onConfirmInstall: confirm, onCancelConfirm: cancelConfirm })
    expect(text(confirming.elements.find(element => element.props.className === 'update-confirm-text'))).toBe('确认重启并安装更新？')
    confirming.buttons.find(button => button.label.includes('确认重启'))!.props.onClick()
    confirming.buttons.find(button => button.label === '取消')!.props.onClick()
    expect(confirm).toHaveBeenCalledTimes(1); expect(cancelConfirm).toHaveBeenCalledTimes(1)
    expect(confirming.buttons.some(button => button.label.includes('下载更新'))).toBe(false)
  })
  it('禁用、最新、错误状态都有明确文案；错误用alert而不是静默或假装最新', () => {
    expect(text(render({ ...initialUpdateState('0.1.0'), phase: 'disabled', reason: '开发版不下载或安装更新' }).elements.find(element => element.props.className === 'update-hint'))).toContain('开发版')
    const latestView = render({ ...initialUpdateState('0.1.0'), phase: 'latest', latestVersion: '0.1.0' })
    expect(text(latestView.elements.find(element => String(element.props.className).startsWith('update-status')))).toBe('已是最新版本')
    expect(latestView.buttons.some(button => button.label.includes('下载更新'))).toBe(false)
    const error = render({ ...base, phase: 'error', hasUpdate: false, error: '无法读取 GitHub 更新源，请检查网络后重试' })
    const alert = error.elements.find(element => element.props.className === 'update-error')!
    expect(alert.props.role).toBe('alert'); expect(text(alert)).toBe('无法读取 GitHub 更新源，请检查网络后重试')
    expect(hasUpdateBadge({ ...base, phase: 'error', hasUpdate: true })).toBe(true)
    expect(hasUpdateBadge({ ...base, phase: 'disabled', hasUpdate: true })).toBe(false)
    expect(hasUpdateBadge({ ...base, hasUpdate: false })).toBe(false)
  })
  it('更新状态文本与进度助手与主进程阶段一致，不把检查中/失败显示为最新', () => {
    expect(updateSummary({ ...base, phase: 'checking' })).toBe('正在检查更新…')
    expect(updateSummary({ ...base, phase: 'latest' })).toBe('已是最新版本')
    expect(updateSummary({ ...base, phase: 'error', error: '网络失败' })).toBe('网络失败')
    expect(updateSummary({ ...base, phase: 'idle' })).toBe('可检查是否有新版本')
    expect(updateProgress({ ...base, phase: 'downloading', progress: 7 })).toBe('7%')
    expect(updateProgress({ ...base, phase: 'downloading' })).toBe('准备下载…')
    expect(updateProgress({ ...base, phase: 'available' })).toBe('')
  })
})
