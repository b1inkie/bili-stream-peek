import { contextBridge, ipcRenderer } from 'electron'
import type { PeekAPI } from '../shared/contracts'

const api: PeekAPI = {
  accounts: {
    list: () => ipcRenderer.invoke('accounts:list'),
    startLogin: () => ipcRenderer.invoke('accounts:login-start'),
    pollLogin: id => ipcRenderer.invoke('accounts:login-poll', id),
    cancelLogin: id => ipcRenderer.invoke('accounts:login-cancel', id),
    select: id => ipcRenderer.invoke('accounts:select', id),
    remove: id => ipcRenderer.invoke('accounts:remove', id),
    validate: id => ipcRenderer.invoke('accounts:validate', id)
  },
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
