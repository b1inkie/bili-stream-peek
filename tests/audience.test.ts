import { describe, expect, it, vi } from 'vitest'
import { AudienceService, parseAudience } from '../src/main/audience'
import { AUDIENCE_LIMIT, formatAudienceScore } from '../src/shared/audience'

const member = (id = 1) => ({ rank: id, uid: id, name: `观众${id}`, score: id === 1 ? 0 : id * 10, wealth_level: 30,
  medal_info: { medal_name: '测试牌', level: 21, target_id: 123456, is_light: 1 }, guard_level: 3,
  uinfo: { medal: { score: 1234 }, guard: { expired_str: '2027-01-01 23:59:59' }, base: { official_info: { title: '公开认证' } }, uhead_frame: { id: 1 } } })
function fixture(rank: unknown = { count: 1234, item: [member()] }) {
  const request = vi.fn(async (url: string | URL | Request, _options?: RequestInit) => Response.json({ code: 0, data: String(url).includes('room_init') ? { room_id: 30370968, uid: 123456 } : rank }))
  const service = new AudienceService(request)
  return { service, request }
}
describe('观众列表安全投影与上限', () => {
  it('总人数用平台count，不用已返回条数替代；最多100条且包含零贡献', () => {
    const snapshot = parseAudience({ count: 1234, item: Array.from({ length: 140 }, (_, index) => member(index + 1)) }, '6', '123456', 1000)
    expect(AUDIENCE_LIMIT).toBe(100)
    expect(snapshot).toMatchObject({ roomId: '6', anchorUid: '123456', total: 1234, fetchedAt: 1000 })
    expect(snapshot.members).toHaveLength(100)
    expect(snapshot.members[0]).toMatchObject({ uid: '1', score: '0', wealthLevel: 30 })
    expect(snapshot.members.at(-1)!.rank).toBe(100)
    expect(parseAudience({ item: [member()] }, '6', '1').total).toBeNull()
    expect(parseAudience({ count: 0, item: [] }, '6', '1').total).toBe(0)
    expect(parseAudience({ count: '1001', item: [] }, '6', '1').total).toBe(1001)
    for (const count of [-1, 1.5, null, true, '人数100', Infinity]) expect(parseAudience({ count, item: [] }, '6', '1').total).toBeNull()
  })
  it('只投影已批准字段，不向页面输出原始包、URL或任意元数据；牌子保留独立归属', () => {
    const raw = { ...member(), face: 'https://external.invalid/avatar', cookie: 'private-cookie', token: 'private-token', extra: { body: 'private' } }
    const result = parseAudience({ count: 2, item: [raw, raw, { uid: 2, uinfo: { base: { name: '嵌套昵称', is_mystery: true }, wealth: { level: 11 }, medal: { name: '另一牌', level: 10, ruid: 789 }, guard: { level: 2 } } }] }, '6', '123456')
    expect(result.members).toHaveLength(2)
    expect(result.members[0]).toEqual({ rank: 1, nickname: '观众1', uid: '1', score: '0', wealthLevel: 30,
      medal: { name: '测试牌', level: 21, targetUid: '123456', lit: true, intimacy: '1234' },
      guardLevel: 3, guardExpiry: '2027-01-01 23:59:59', officialTitle: '公开认证', hasHeadFrame: true, mystery: false })
    expect(result.members[1]).toMatchObject({ nickname: '嵌套昵称', mystery: true, wealthLevel: 11, guardLevel: 2, medal: { name: '另一牌', targetUid: '789' } })
    expect(JSON.stringify(result)).not.toMatch(/private|external|cookie|token|face|uinfo/)
  })
  it('限制异常数值/文本且纯文本保留，不将缺少粉丝牌/总人数伪装为0或解析失败伪装空列表', () => {
    const result = parseAudience({ item: [null, false, [], { name: '\u0000昵称\u202e', score: '10000000000000000000000', wealth_level: -1, uid: 'https://evil.com', medal_info: {} }, { name: '<b>文字</b>', score: -1, uid: Number.MAX_SAFE_INTEGER + 1, rank: -1 }, { name: '字'.repeat(100), is_mystery: true }] }, '6', '1')
    expect(result.members).toHaveLength(3)
    expect(result.members[0]).toMatchObject({ nickname: '昵称', uid: null, wealthLevel: null, medal: null })
    expect(result.members[1]).toMatchObject({ nickname: '<b>文字</b>', uid: null, score: null })
    expect(Array.from(result.members[2].nickname)).toHaveLength(64)
    expect(formatAudienceScore('10000000000000000000000')).toBe('10,000,000,000,000,000,000,000')
    expect(formatAudienceScore(null)).toBe('—')
    expect(formatAudienceScore('0')).toBe('0')
    expect(() => parseAudience({}, '6', '1')).toThrow('有效观众列表')
    expect(() => parseAudience({ item: 'bad' }, '6', '1')).toThrow()
  })
})
describe('固定匿名观众请求', () => {
  it('只访问公开room_init与queryContributionRank，解析真实roomid/主播UID，固定100条贡献排序；不携凭据或自动轮询', async () => {
    const f = fixture()
    try {
      expect(f.request).not.toHaveBeenCalled()
      const result = await f.service.list('6')
      expect(result.total).toBe(1234)
      expect(f.request).toHaveBeenCalledTimes(2)
      expect(String(f.request.mock.calls[0][0])).toBe('https://api.live.bilibili.com/room/v1/Room/room_init?id=6')
      const rankURL = new URL(String(f.request.mock.calls[1][0]))
      expect(rankURL.origin + rankURL.pathname).toBe('https://api.live.bilibili.com/xlive/general-interface/v1/rank/queryContributionRank')
      expect(Object.fromEntries(rankURL.searchParams)).toEqual({ room_id: '30370968', ruid: '123456', type: 'online_rank', switch: 'contribution_rank', page: '1', page_size: '100', platform: 'web', web_location: '444.8' })
      for (const [, options] of f.request.mock.calls) {
        expect(options).toMatchObject({ method: 'GET', credentials: 'omit', redirect: 'error' })
        expect(options!.signal).toBeInstanceOf(AbortSignal)
        expect(options!.headers).not.toHaveProperty('Cookie')
        expect(options!.body).toBeUndefined()
      }
      expect(result.members[0].score).toBe('0')
      await f.service.list('6')
      expect(f.request).toHaveBeenCalledTimes(4) // 每次显式打开才读取新快照，不长期缓存名单。
      expect(JSON.stringify(f.request.mock.calls)).not.toMatch(/roomEntryAction|\/msg\/send|wss:|getDanmuInfo|nav/)
    } finally { f.service.dispose() }
  })
  it('同房同时查询合并，最多4个并发；取消拒绝晚到结果，不复用旧请求占位', async () => {
    const f = fixture()
    const resolves: ((value: Response) => void)[] = []
    f.request.mockImplementation(() => new Promise(resolve => { resolves.push(resolve) }))
    const first = f.service.list('6'), same = f.service.list('6')
    expect(first).toBe(same)
    const pending = [first, f.service.list('7'), f.service.list('8'), f.service.list('9')]
    await expect(f.service.list('10')).rejects.toThrow('过多')
    const failures = pending.map(result => expect(result).rejects.toThrow('取消'))
    const signal = f.request.mock.calls[0][1]!.signal!
    f.service.clear()
    expect(signal.aborted).toBe(true)
    for (const resolve of resolves) resolve(Response.json({ code: 0, data: { room_id: 6, uid: 123 } }))
    await Promise.all(failures)
    expect(f.request).toHaveBeenCalledTimes(4)
    f.service.dispose()
    await expect(f.service.list('6')).rejects.toThrow('关闭')
  })
  it('HTTP错误、风控、JSON异常、房间身份错误和名单缺失均脱敏失败，不借用账号、不自动重试', async () => {
    const variants = [
      () => { throw new Error('unsafe-cookie-content') },
      () => new Response(null, { status: 302 }), () => new Response(null, { status: 500 }), () => new Response('not-json'),
      () => Response.json({ code: -101, message: 'unsafe' }),
      () => Response.json({ code: 0, data: { room_id: 'https://evil.com', uid: 123 } }),
      () => Response.json({ code: 0, data: { room_id: 6, uid: 'not-uid' } })
    ]
    for (const respond of variants) {
      const f = fixture(); f.request.mockImplementationOnce(async () => respond())
      await expect(f.service.list('6')).rejects.toThrow('观众列表暂不可用')
      expect(f.request).toHaveBeenCalledTimes(1); f.service.dispose()
    }
    const f = fixture({ count: 5 })
    await expect(f.service.list('6')).rejects.toThrow('观众列表暂不可用')
    expect(f.request).toHaveBeenCalledTimes(2); f.service.dispose()
  })
  it('大响应有界，非法房号不发网，也没有renderer任意URL/分页输入', async () => {
    const f = fixture()
    f.request.mockResolvedValueOnce(new Response(' '.repeat(2 * 1024 * 1024 + 1)))
    await expect(f.service.list('6')).rejects.toThrow('观众列表暂不可用')
    expect(f.request).toHaveBeenCalledTimes(1)
    expect(() => f.service.list('https://evil.com')).toThrow()
    expect(f.request).toHaveBeenCalledTimes(1)
    f.service.dispose()
  })
})
