import { test } from 'vitest'
import assert from 'node:assert/strict'
import { expectedServiceProcesses, processIdentityMatch, retainedServiceProcesses } from './process-identity.mjs'

const nodePath = 'C:/Program Files/nodejs/node.exe', electronPath = 'F:/projs/bili-stream-peek/node_modules/electron/dist/electron.exe'
const node = { pid: 11960, name: 'node.exe', executablePath: nodePath, createdAt: '1000' }

test('PID创建时间变化即为复用，即使名称和路径完全相同也不能当原进程', () => {
  assert.equal(processIdentityMatch(node, { ...node }), 'same')
  assert.equal(processIdentityMatch(node, { ...node, createdAt: '2000' }), 'different')
  assert.equal(processIdentityMatch(node, { ...node, executablePath: 'C:\\PROGRAM FILES\\nodejs\\NODE.EXE' }), 'same')
  assert.equal(processIdentityMatch(node, { ...node, executablePath: 'D:/other/node.exe' }), 'different')
})
test('旧记录不含创建时间时可识别明确的不同程序，但同名/证据缺失仍保守保留', () => {
  const legacy = { pid: 11960, name: 'node.exe', executablePath: nodePath }
  const nvidia = { pid: 11960, name: 'NVIDIA Overlay.exe', executablePath: 'C:/Program Files/NVIDIA Corporation/NVIDIA App/CEF/NVIDIA Overlay.exe', createdAt: '2000' }
  assert.equal(processIdentityMatch(legacy, nvidia), 'different')
  assert.equal(processIdentityMatch(legacy, node), 'unknown')
  assert.equal(processIdentityMatch(legacy, undefined), 'unknown')
  assert.equal(processIdentityMatch(legacy, { pid: 11960 }), 'unknown')
  assert.equal(processIdentityMatch({ pid: 8772, name: 'conhost.exe' }, { pid: 8772, name: 'conhost.exe' }), 'unknown')
  assert.equal(processIdentityMatch({ pid: 8772, name: 'unknown' }, { pid: 8772, name: 'conhost.exe' }), 'unknown')
})
test('旧entry/worker/main记录补充预期程序身份，已保存指纹优先，无关资源不得丢失', () => {
  const state = { pid: 23820, workerPid: 11960, mainPid: 25244, resources: [{ pid: 8772, name: 'conhost.exe' }, { pid: 11960, name: 'node.exe' }], processIdentities: [node] }
  const records = expectedServiceProcesses(state, nodePath, electronPath)
  assert.equal(records.length, 4)
  assert.deepEqual(records.find(item => item.pid === 11960), node)
  assert.equal(records.find(item => item.pid === 23820).executablePath, nodePath)
  assert.equal(records.find(item => item.pid === 25244).executablePath, electronPath)
  assert.deepEqual(records.find(item => item.pid === 8772), { pid: 8772, name: 'conhost.exe' })
})
test('仅排除有确切复用证据或已退出PID，真实残留/无法读取身份不得默认为已退出', () => {
  const expected = [node, { pid: 1, name: 'node.exe' }, { pid: 2, name: 'electron.exe' }, { pid: 3, name: 'conhost.exe' }, { pid: 4, name: 'node.exe' }]
  const current = [{ ...node, createdAt: '2000' }, { pid: 1, name: 'node.exe' }, { pid: 2, name: 'electron.exe' }]
  const retained = retainedServiceProcesses(expected, current, new Set([11960, 1, 2, 3]))
  assert.deepEqual(retained.map(item => item.pid), [1, 2, 3])
  assert.deepEqual(retainedServiceProcesses([node], [node], new Set([11960])), [node])
  assert.deepEqual(retainedServiceProcesses([node], [{ ...node, createdAt: '2000' }], new Set([11960])), [])
})
