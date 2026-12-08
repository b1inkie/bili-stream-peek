import { basename } from 'node:path'

function pathKey(value) { return typeof value === 'string' && value ? value.replace(/\\/g, '/').toLowerCase() : undefined }
/** PID本身不是身份；缺少证据时返回unknown，不能把归属不明当成已退出。 */
export function processIdentityMatch(expected, current) {
  if (!current) return 'unknown'
  if (expected.createdAt && current.createdAt) {
    if (expected.createdAt !== current.createdAt) return 'different'
    const before = pathKey(expected.executablePath), after = pathKey(current.executablePath)
    if (before && after) return before === after ? 'same' : 'different'
  }
  const expectedPath = pathKey(expected.executablePath), currentPath = pathKey(current.executablePath)
  if (expectedPath && currentPath && expectedPath !== currentPath) return 'different'
  const expectedName = expected.name?.toLowerCase(), currentName = current.name?.toLowerCase()
  if (expectedName && expectedName !== 'unknown' && currentName && currentName !== 'unknown' && expectedName !== currentName) return 'different'
  return 'unknown'
}

export function expectedServiceProcesses(state, nodePath, electronPath) {
  const records = new Map()
  for (const resource of state.resources || []) if (resource.pid) records.set(resource.pid, { ...resource })
  for (const [pid, executablePath] of [[state.pid, nodePath], [state.workerPid, nodePath], [state.mainPid, electronPath]]) {
    if (pid) records.set(pid, { pid, name: basename(executablePath.replace(/\\/g, '/')), executablePath, ...records.get(pid) })
  }
  for (const identity of state.processIdentities || []) {
    if (records.has(identity.pid)) records.set(identity.pid, { ...records.get(identity.pid), ...identity })
  }
  return [...records.values()]
}

/** 仅排除有明确复用证据的PID；活着但无法读身份的进程必须继续阻止启动。 */
export function retainedServiceProcesses(expected, current, livePids) {
  const byPid = new Map(current.map(item => [item.pid, item]))
  return expected.filter(item => livePids.has(item.pid) && processIdentityMatch(item, byPid.get(item.pid)) !== 'different')
}
