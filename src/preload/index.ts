import { contextBridge, ipcRenderer } from 'electron'
import type { PeekAPI } from '../shared/contracts'

const api: PeekAPI = {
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
