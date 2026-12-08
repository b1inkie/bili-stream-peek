import { test } from 'vitest'
import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { alive, processIdentities, root, stopOwned } from './runtime.mjs'

const options = { service: 'ai-test', name: 'ai-test', port: 12345 }
async function record(extra) {
  const directory = await mkdtemp(join(tmpdir(), 'peek-process-identity-'))
  const paths = { state: join(directory, 'state.json') }
  const deadPid = 2147483647
  assert.equal(alive(deadPid), false)
  const state = { root, ...options, runId: 'test-run', pid: deadPid, ...extra }
  await writeFile(paths.state, JSON.stringify(state))
  return { paths, state, dispose: () => rm(directory, { recursive: true, force: true }) }
}

test('实际创建时间指纹可以识别复用的存活PID，清理旧记录但不结束当前进程', async () => {
  const [identity] = processIdentities([process.pid])
  assert.ok(identity.createdAt)
  assert.ok(identity.executablePath)
  const fixture = await record({ workerPid: process.pid, processIdentities: [{ ...identity, createdAt: '1' }] })
  try {
    assert.deepEqual(await stopOwned(fixture.paths, options), { stopped: false })
    await assert.rejects(readFile(fixture.paths.state), { code: 'ENOENT' })
    assert.equal(alive(process.pid), true)
  } finally { await fixture.dispose() }
}, 15000)

test('入口PID也已复用时不访问旧管道或停止当前进程，其他原资源仍需核查', async () => {
  const [identity] = processIdentities([process.pid])
  const fixture = await record({ pid: process.pid, pipe: 'must-not-connect', processIdentities: [{ ...identity, createdAt: '1' }] })
  try {
    assert.deepEqual(await stopOwned(fixture.paths, options), { stopped: false })
    await assert.rejects(readFile(fixture.paths.state), { code: 'ENOENT' })
    assert.equal(alive(process.pid), true)
  } finally { await fixture.dispose() }
}, 15000)
test('入口消失但worker身份仍匹配必须拒绝启动并保留记录，不能把真残留当PID复用', async () => {
  const [identity] = processIdentities([process.pid])
  const fixture = await record({ workerPid: process.pid, processIdentities: [identity] })
  try {
    await assert.rejects(stopOwned(fixture.paths, options), /原资源仍存活或身份无法确认/)
    assert.deepEqual(JSON.parse(await readFile(fixture.paths.state, 'utf8')), fixture.state)
    assert.equal(alive(process.pid), true)
  } finally { await fixture.dispose() }
}, 15000)

test('旧记录没有指纹且活着的同名worker身份不足时继续拒绝，错误实例身份不清理任何记录', async () => {
  const fixture = await record({ workerPid: process.pid })
  try {
    await assert.rejects(stopOwned(fixture.paths, options), /原资源仍存活或身份无法确认/)
    await assert.rejects(stopOwned(fixture.paths, { ...options, name: 'preview' }), /实例身份或端口不匹配/)
    assert.deepEqual(JSON.parse(await readFile(fixture.paths.state, 'utf8')), fixture.state)
    assert.equal(alive(process.pid), true)
  } finally { await fixture.dispose() }
}, 15000)
