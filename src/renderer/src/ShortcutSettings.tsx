import { useState, type KeyboardEvent } from 'react'
import { RotateCcw } from 'lucide-react'
import { captureShortcut, defaultShortcuts, sameShortcut, shortcutLabel, SHORTCUT_LABEL } from '../../shared/shortcuts'
import { useBoard } from './store'
import { IconButton } from './ui'

export function ShortcutSettings() {
  const binding = useBoard(state => state.shortcuts.toggleSidebar)
  const setShortcut = useBoard(state => state.setShortcut)
  const [recording, setRecording] = useState(false)
  const [error, setError] = useState('')
  const isDefault = sameShortcut(binding, defaultShortcuts().toggleSidebar)
  const record = (event: KeyboardEvent<HTMLButtonElement>) => {
    if (!recording) return
    const captured = captureShortcut(event.nativeEvent)
    if (captured.type === 'skip') { setRecording(false); setError(''); return }
    event.preventDefault()
    event.stopPropagation()
    if (captured.type === 'cancel') { setRecording(false); setError('') }
    if (captured.type === 'invalid') setError(captured.message)
    if (captured.type === 'binding') { setShortcut('toggleSidebar', captured.binding); setRecording(false); setError('') }
  }
  return <div className="shortcut-settings">
    <div className="shortcut-setting-row">
      <span className="shortcut-action-name">{SHORTCUT_LABEL}</span>
      <button type="button" className={`shortcut-recorder ${recording ? 'is-recording' : ''}`} data-shortcut-recorder
        aria-label={`修改${SHORTCUT_LABEL}快捷键`} aria-pressed={recording} aria-describedby="shortcut-record-message"
        onClick={() => { setRecording(true); setError('') }} onKeyDown={record}
        onBlur={() => { setRecording(false); setError('') }}>{recording ? '请按组合键…' : shortcutLabel(binding)}</button>
      <IconButton label={`恢复${SHORTCUT_LABEL}默认快捷键`} hint="恢复默认" disabled={isDefault && !recording}
        onClick={() => { setRecording(false); setError(''); setShortcut('toggleSidebar', defaultShortcuts().toggleSidebar) }}><RotateCcw size={15} /></IconButton>
    </div>
    <p id="shortcut-record-message" className={`shortcut-record-message ${error ? 'has-error' : ''}`} role={error ? 'alert' : 'status'}>{error || (recording ? '按下组合键设置，Esc 取消。' : '')}</p>
  </div>
}
