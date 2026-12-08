import { test } from 'vitest'
import assert from 'node:assert/strict'
import { serviceProcessTree } from './process-tree.mjs'

const process = (ProcessId, ParentProcessId, Name) => ({ ProcessId, ParentProcessId, Name })
test('排除本次检查器及 conhost，保留服务派生的同名资源', () => {
  const items = [process(1, 0, 'node.exe'), process(2, 1, 'electron.exe'), process(3, 2, 'conhost.exe'), process(4, 1, 'powershell.exe'), process(5, 4, 'conhost.exe'), process(6, 5, 'probe.exe'), process(9, 0, 'other.exe')]
  assert.deepEqual(serviceProcessTree(items, 1, 4).sort((a, b) => a.pid - b.pid), [{ pid: 1, name: 'node.exe' }, { pid: 2, name: 'electron.exe' }, { pid: 3, name: 'conhost.exe' }])
})
test('检查器在服务树外不影响结果；不按进程名全局忽略', () => {
  const items = [process(1, 0, 'node.exe'), process(2, 1, 'powershell.exe'), process(3, 2, 'conhost.exe'), process(4, 8, 'powershell.exe')]
  assert.equal(serviceProcessTree(items, 1, 4).length, 3)
})
test('多根及陈旧根记录仍可核对，循环关系不会无限遍历', () => {
  const items = [process(2, 3, 'electron.exe'), process(3, 2, 'utility.exe')]
  assert.deepEqual(serviceProcessTree(items, [1, 2, 3, 3], 99).sort((a, b) => a.pid - b.pid), [{ pid: 1, name: 'unknown' }, { pid: 2, name: 'electron.exe' }, { pid: 3, name: 'utility.exe' }])
})
test('资源快照保留创建时间和可执行文件路径用于PID复用核验，不保留命令行', () => {
  const item = { ...process(2, 1, 'node.exe'), ExecutablePath: 'C:/Program Files/nodejs/node.exe', CreatedAt: '638000000000000001', CommandLine: 'do-not-store-command-line' }
  assert.deepEqual(serviceProcessTree([item], 2, 99), [{ pid: 2, name: 'node.exe', executablePath: item.ExecutablePath, createdAt: item.CreatedAt }])
})
