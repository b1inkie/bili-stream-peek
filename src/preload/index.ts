import { contextBridge, ipcRenderer } from 'electron'
import type { PeekAPI } from '../shared/contracts'
import type { UpdateState } from '../shared/updates'

const api: PeekAPI = {
  accounts: {
    list: () => ipcRenderer.invoke('accounts:list'),
    startLogin: () => ipcRenderer.invoke('accounts:login-start'),
    pollLogin: id => ipcRenderer.invoke('accounts:login-poll', id),
    cancelLogin: id => ipcRenderer.invoke('accounts:login-cancel', id),
    select: id => ipcRenderer.invoke('accounts:select', id),
    remove: id => ipcRenderer.invoke('accounts:remove', id),
    validate: id => ipcRenderer.invoke('accounts:validate', id),
    setAutoEnterDefault: value => ipcRenderer.invoke('accounts:auto-enter-default', value)
  },
  roomEntry: {
    list: () => ipcRenderer.invoke('room-entry:list'),
    enter: (roomId, accountId) => ipcRenderer.invoke('room-entry:enter', { roomId, accountId }),
    leave: roomId => ipcRenderer.invoke('room-entry:leave', roomId)
  },
  danmaku: {
    start: roomId => ipcRenderer.invoke('danmaku:start', roomId),
    read: (subscription, after) => ipcRenderer.invoke('danmaku:read', { subscription, after }),
    stop: subscription => ipcRenderer.invoke('danmaku:stop', subscription),
    history: (roomId, before) => ipcRenderer.invoke('danmaku:history', { roomId, before })
  },
  danmakuSend: { send: input => ipcRenderer.invoke('danmaku:send', input) },
  audience: { list: roomId => ipcRenderer.invoke('audience:list', roomId) },
  updates: {
    status: () => ipcRenderer.invoke('updates:status'),
    check: () => ipcRenderer.invoke('updates:check'),
    download: () => ipcRenderer.invoke('updates:download'),
    cancel: () => ipcRenderer.invoke('updates:cancel'),
    install: () => ipcRenderer.invoke('updates:install'),
    onChange: (listener: (state: UpdateState) => void) => {
      const handler = (_event: unknown, state: UpdateState) => listener(state)
      ipcRenderer.on('updates:changed', handler)
      return () => { ipcRenderer.removeListener('updates:changed', handler) }
    }
  },
  openAuthorBilibili: () => ipcRenderer.invoke('about:open-author-bilibili'),
  loadWorkspace: () => ipcRenderer.invoke('workspace:load'),
  saveWorkspace: workspace => ipcRenderer.invoke('workspace:save', workspace),
  lookupRoom: input => ipcRenderer.invoke('room:lookup', input),
  checkRoomStatus: roomId => ipcRenderer.invoke('room:status', roomId),
  copyRoomAddress: input => ipcRenderer.invoke('room:copy-address', input),
  resolveRoom: (id, quality) => ipcRenderer.invoke('room:resolve', { id, quality }),
  releaseStream: token => ipcRenderer.invoke('stream:release', token),
  windowAction: action => ipcRenderer.invoke('window:action', action)
}
contextBridge.exposeInMainWorld('peek', api)
