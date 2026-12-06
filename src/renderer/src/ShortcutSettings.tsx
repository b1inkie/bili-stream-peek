import { useState, type KeyboardEvent } from 'react'
import { RotateCcw } from 'lucide-react'
import { captureShortcut, defaultShortcuts, sameShortcut, shortcutActions, shortcutConflict, shortcutLabel, type ShortcutBinding, type ShortcutId } from '../../shared/shortcuts'
import { useBoard } from './store'
import { Hint, IconButton } from './ui'

export function ShortcutSettings() {
  return <div className="shortcut-settings">{shortcutActions.map(action => <ShortcutSettingRow key={action.id} id={action.id} />)}</div>
}

export function ShortcutSettingRow({ id }: { id: ShortcutId }) {
  const shortcuts = useBoard(state => state.shortcuts)
  const binding = shortcuts[id]
  const { label, description } = shortcutActions.find(action => action.id === id)!
  const setShortcut = useBoard(state => state.setShortcut)
  const [recording, setRecording] = useState(false)
  const [error, setError] = useState('')
  const isDefault = sameShortcut(binding, defaultShortcuts()[id])
  const showMessage = recording || !!error
  const assign = (binding: ShortcutBinding) => {
    const problem = shortcutConflict(id, binding, shortcuts)
    if (problem) { setError(problem); return }
    try { setShortcut(id, binding); setRecording(false); setError('') }
    catch (error) { setError(error instanceof Error ? error.message : '快捷键设置失败') }
  }
  const record = (event: KeyboardEvent<HTMLButtonElement>) => {
    if (!recording) return
    const captured = captureShortcut(event.nativeEvent)
    if (captured.type === 'skip') { setRecording(false); setError(''); return }
    event.preventDefault()
    event.stopPropagation()
    if (captured.type === 'cancel') { setRecording(false); setError('') }
    if (captured.type === 'invalid') setError(captured.message)
    if (captured.type === 'binding') assign(captured.binding)
  }
  return <div className="shortcut-setting" data-shortcut-id={id}>
    <div className="shortcut-setting-row">
      <Hint delayDuration={50} side="top" disabled={recording} label={<><strong className="tooltip-title">{label}</strong><span className="tooltip-description">{description}</span></>}><span className="shortcut-action-name" tabIndex={0}>{label}</span></Hint>
      <Hint delayDuration={50} side="top" disabled={recording} label="点击后按下新的快捷键，Esc 取消；右侧按钮可恢复默认。">
      <button type="button" className={`shortcut-recorder ${recording ? 'is-recording' : ''}`} data-shortcut-recorder
        aria-label={`修改${label}快捷键`} aria-pressed={recording} aria-describedby={showMessage ? `shortcut-record-message-${id}` : undefined}
        onClick={() => { setRecording(true); setError('') }} onKeyDown={record}
        onBlur={() => { setRecording(false); setError('') }}>{recording ? '请按组合键…' : shortcutLabel(binding)}</button>
      </Hint>
      <IconButton label={`恢复${label}默认快捷键`} hint="恢复默认" hintSide="top" hintDelayDuration={50} disabled={isDefault && !recording}
        onClick={() => assign(defaultShortcuts()[id])}><RotateCcw size={15} /></IconButton>
    </div>
    {showMessage && <p id={`shortcut-record-message-${id}`} className={`shortcut-record-message ${error ? 'has-error' : ''}`} role={error ? 'alert' : 'status'}>{error || '按下组合键设置，Esc 取消。'}</p>}
  </div>
}
