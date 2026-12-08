import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { DanmakuHistoryCache } from '../src/main/danmaku/history'
import { FileDanmakuHistoryStore, type StoredDanmakuHistory } from '../src/main/danmaku/history-store'
import { DanmakuService } from '../src/main/danmaku/service'
import type { DanmakuContent } from '../src/shared/danmaku'

const directories: string[] = []
beforeEach(() => { vi.useFakeTimers(); vi.setSystemTime(new Date(2026, 5, 1, 23, 59, 50)) })
afterEach(async () => { vi.useRealTimers(); for (const directory of directories.splice(0)) await rm(directory, { recursive: true, force: true }) })
async function folder() { const path = await mkdtemp(join(tmpdir(), 'peek-danmaku-disk-')); directories.push(path); return path }
const text = (value: string): DanmakuContent => ({ text: value, username: '公开昵称', color: '#ffffff', sentAt: Date.now() })
const document = (roomId = '6'): StoredDanmakuHistory => ({ version: 1, roomId, day: '2026-06-01', sequence: 1, messages: [{ id: 1, ...text('今日记录'), receivedAt: Date.now() }] })
describe('弹幕分房本地仓储', () => {
  it('串行原子写入，重建仓储恢复；仅允许正文/昵称/颜色/时间等白名单，不混入凭据或原始消息', async () => {
    const directory = await folder(), store = new FileDanmakuHistoryStore(directory)
    expect(await store.load('6')).toBeUndefined()
    const first = document(), second = { ...document('7'), messages: [{ ...document().messages[0], text: '另一房间' }] }
    await Promise.all([store.save(first), store.save(second)])
    await store.save({ ...first, sequence: 2, messages: [...first.messages, { ...first.messages[0], id: 2, text: '新记录', cookie: 'secret-cookie', token: 'secret-token', uid: 'secret-uid' }], credentials: 'secret-credentials' } as StoredDanmakuHistory)
    await store.flush()
    const saved = await new FileDanmakuHistoryStore(directory).load('6')
    expect(saved!.messages.map(message => message.text)).toEqual(['今日记录', '新记录'])
    expect(await new FileDanmakuHistoryStore(directory).load('7')).toEqual(second)
    expect(await readdir(directory)).toEqual(['6.json', '7.json'])
    expect(await readFile(join(directory, '6.json'), 'utf8')).not.toMatch(/secret|cookie|token|uid|credentials/)
    await expect(store.load('../6')).rejects.toThrow()
  })
  it('损坏/错房/重复序号/超限文件不覆盖，修好后可重新读取；实例数据目录完全隔离', async () => {
    const directory = await folder(), store = new FileDanmakuHistoryStore(directory)
    for (const broken of ['not-json', JSON.stringify({ ...document(), roomId: '7' }), JSON.stringify({ ...document(), messages: [document().messages[0], document().messages[0]] })]) {
      await writeFile(join(directory, '6.json'), broken)
      await expect(store.load('6')).rejects.toThrow('原文件已保留')
      expect(await readFile(join(directory, '6.json'), 'utf8')).toBe(broken)
    }
    await writeFile(join(directory, '6.json'), JSON.stringify(document()))
    expect(await store.load('6')).toEqual(document())
    const other = new FileDanmakuHistoryStore(await folder())
    expect(await other.load('6')).toBeUndefined()
  })
})
describe('弹幕停止、退出和重开后的历史恢复', () => {
  it('关闭/清理接收不删磁盘，dispose后flush仍写最后一批；新主进程先恢复100条，历史不启动网络', async () => {
    const directory = await folder(), emitters: ((items: DanmakuContent[]) => void)[] = []
    const provider = { connect: vi.fn(async (_id: string, _signal: AbortSignal, emit: (items: DanmakuContent[]) => void) => { emitters.push(emit); return { close: vi.fn() } }) }
    const service = new DanmakuService(provider, Date.now, undefined, new FileDanmakuHistoryStore(directory))
    await service.prepare('6'); const id = service.start('6'); await Promise.resolve()
    for (let batch = 0; batch < 3; batch++) emitters[0](Array.from({ length: 100 }, (_, index) => text(`记录${batch * 100 + index + 1}`)))
    service.stop(id); service.clear(); service.dispose(); await service.flush()
    const restored = new DanmakuService(provider, Date.now, undefined, new FileDanmakuHistoryStore(directory))
    try {
      await restored.prepare('6')
      const recent = restored.history('6')
      expect(recent.messages).toHaveLength(100); expect(recent.cursor).toBe(300); expect(recent.hasMore).toBe(true)
      expect(recent.messages[0].text).toBe('记录201')
      expect(restored.history('6', recent.messages[0].id).messages[0].text).toBe('记录101')
      expect(provider.connect).toHaveBeenCalledTimes(1) // 读取本地历史不连接、不进房。
      const resumed = restored.start('6'); await Promise.resolve()
      expect(restored.read(resumed, recent.cursor).messages).toEqual([])
      emitters[1]([text('新进程接收')])
      expect(restored.read(resumed, recent.cursor).messages[0].id).toBe(301)
    } finally { restored.dispose(); await restored.flush() }
  })
  it('启动只读取文件不清记录；次日打开该房间才清非今日并保存，另一房间文件保持原样', async () => {
    const directory = await folder(), repository = new FileDanmakuHistoryStore(directory), cache = new DanmakuHistoryCache(Date.now, repository)
    await cache.prepare('6'); await cache.prepare('7')
    const room = cache.open('6'), other = cache.open('7')
    cache.append(room, [text('昨日')]); cache.append(other, [text('其他房间昨日')])
    vi.setSystemTime(new Date(2026, 5, 2, 0, 0, 10))
    cache.append(room, [text('今日')]); cache.close(); await cache.flush()
    const beforeOther = await readFile(join(directory, '7.json'), 'utf8')
    const reopened = new DanmakuHistoryCache(Date.now, new FileDanmakuHistoryStore(directory))
    try {
      await reopened.prepare('6')
      expect((await repository.load('6'))!.messages).toHaveLength(2)
      expect(reopened.page('6').messages.map(message => message.text)).toEqual(['今日'])
      await reopened.flush()
      expect((await repository.load('6'))!.messages.map(message => message.text)).toEqual(['今日'])
      expect(await readFile(join(directory, '7.json'), 'utf8')).toBe(beforeOther)
    } finally { reopened.close(); await reopened.flush() }
  })
  it('读取损坏文件不启用空历史写回；自动保存失败有状态提示且退出flush可重试，已存消息保留', async () => {
    const directory = await folder(), file = join(directory, '6.json')
    await writeFile(file, 'damaged-history')
    const broken = new DanmakuHistoryCache(Date.now, new FileDanmakuHistoryStore(directory))
    await expect(broken.prepare('6')).rejects.toThrow('原文件已保留')
    expect(() => broken.open('6')).toThrow('尚未恢复')
    await broken.flush()
    expect(await readFile(file, 'utf8')).toBe('damaged-history')
    broken.close()
    const repository = { load: vi.fn(async () => undefined), save: vi.fn(async (_document: StoredDanmakuHistory) => {}), flush: vi.fn(async () => {}) }
    const cache = new DanmakuHistoryCache(Date.now, repository)
    await cache.prepare('6'); cache.append(cache.open('6'), [text('未写成功但仍在内存')])
    repository.save.mockRejectedValueOnce(new Error('private path/body'))
    await vi.advanceTimersByTimeAsync(1000)
    expect(cache.page('6').storageError).toContain('未能保存')
    expect(cache.page('6').messages).toHaveLength(1)
    cache.close(); await cache.flush()
    expect(repository.save).toHaveBeenCalledTimes(2)
    expect(cache.page('6').storageError).toBeUndefined()
  })
  it('某房间磁盘保存失败不阻止其他房间刷盘，失败房间保留待写并可重试', async () => {
    const repository = { load: vi.fn(async () => undefined), save: vi.fn(async (_document: StoredDanmakuHistory) => {}), flush: vi.fn(async () => {}) }
    const cache = new DanmakuHistoryCache(Date.now, repository)
    await cache.prepare('6'); await cache.prepare('7')
    cache.append(cache.open('6'), [text('第一个房间')]); cache.append(cache.open('7'), [text('第二个房间')])
    repository.save.mockRejectedValueOnce(new Error('disk unavailable'))
    await expect(cache.flush()).rejects.toThrow('保存失败')
    expect(repository.save.mock.calls.map(([record]) => record.roomId)).toEqual(['6', '7'])
    expect(cache.page('6').storageError).toBeTruthy(); expect(cache.page('7').storageError).toBeUndefined()
    cache.close(); await cache.flush()
    expect(repository.save.mock.calls.map(([record]) => record.roomId)).toEqual(['6', '7', '6'])
    expect(cache.page('6').storageError).toBeUndefined()
  })
  it('并发prepare只读一次，持续接收期间序列化写入不丢最后一次更新', async () => {
    let complete!: () => void
    const repository = { load: vi.fn(async () => undefined), save: vi.fn(async (_document: StoredDanmakuHistory) => {}), flush: vi.fn(async () => {}) }
    const cache = new DanmakuHistoryCache(Date.now, repository)
    await Promise.all([cache.prepare('6'), cache.prepare('6')])
    expect(repository.load).toHaveBeenCalledTimes(1)
    const room = cache.open('6'); cache.append(room, [text('第一条')])
    repository.save.mockImplementationOnce(() => new Promise(resolve => { complete = resolve }))
    const pending = cache.flush(); await Promise.resolve(); await Promise.resolve()
    cache.append(room, [text('保存过程中的第二条')])
    complete(); await pending; await cache.flush()
    expect(repository.save).toHaveBeenCalledTimes(2)
    expect(repository.save.mock.calls[1][0].messages.map(message => message.text)).toEqual(['第一条', '保存过程中的第二条'])
    cache.close()
  })
})
