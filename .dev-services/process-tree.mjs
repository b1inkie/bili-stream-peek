/** 排除这次快照采集器本身及其子树，不按进程名称过滤真实服务资源。 */
export function serviceProcessTree(items, roots, observerPid) {
  const byPid = new Map(items.map(item => [item.ProcessId, item]))
  const children = new Map()
  for (const item of items) {
    const group = children.get(item.ParentProcessId) || []
    group.push(item.ProcessId)
    children.set(item.ParentProcessId, group)
  }
  function collect(seeds, excluded = new Set()) {
    const found = new Set()
    const pending = [...seeds]
    while (pending.length) {
      const pid = pending.pop()
      if (!pid || found.has(pid) || excluded.has(pid)) continue
      found.add(pid)
      pending.push(...(children.get(pid) || []))
    }
    return found
  }
  const observerTree = collect([observerPid])
  const owned = collect(Array.isArray(roots) ? roots : [roots], observerTree)
  return [...owned].map(pid => {
    const item = byPid.get(pid)
    return { pid, name: item?.Name || 'unknown', ...(item?.ExecutablePath ? { executablePath: item.ExecutablePath } : {}), ...(item?.CreatedAt ? { createdAt: item.CreatedAt } : {}) }
  })
}
