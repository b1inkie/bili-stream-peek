import { describe, expect, it } from 'vitest'
import { qualitySchema } from '../src/shared/contracts'
import { availableQualityLevels, preferredQualityQn, qualityFeedback, qualityRequestQn } from '../src/shared/quality'

const descriptions = [{ qn: 80, desc: '流畅' }, { qn: 150, desc: '高清' }, { qn: 10000, desc: '原画' }, { qn: 20000, desc: '4K' }]
describe('真实可用画质', () => {
  it('仅提供原画时不把总名称表中的高清/4K伪造成可选项', () => {
    expect(availableQualityLevels(10000, [10000], descriptions)).toEqual([{ qn: 10000, label: '原画' }])
  })
  it('按当前流 accept_qn 生成选项，去重排序和验证，始终包含实际档位', () => {
    expect(availableQualityLevels(150, ['10000', 80, 80, 0, -1, 'bad', null, 1.5, 99999999], descriptions)).toEqual([{ qn: 80, label: '流畅' }, { qn: 150, label: '高清' }, { qn: 10000, label: '原画' }])
    expect(availableQualityLevels(250, undefined, descriptions)).toEqual([{ qn: 250, label: '画质 250' }])
  })
  it('兼容旧策略及实际数字档位，拒绝无效数值', () => {
    expect(qualitySchema.parse('preview')).toBe('preview')
    expect(qualitySchema.parse('high')).toBe('high')
    expect(qualitySchema.parse(150)).toBe(150)
    for (const value of [0, -1, NaN, 1.5, '150', 99999999]) expect(qualitySchema.safeParse(value).success).toBe(false)
    expect(qualityRequestQn('preview')).toBe(80)
    expect(qualityRequestQn('high')).toBe(10000)
    expect(qualityRequestQn(150)).toBe(150)
    const levels = availableQualityLevels(10000, [150, 250, 10000], descriptions)
    expect(preferredQualityQn('preview', levels)).toBe(150)
    expect(preferredQualityQn('high', levels)).toBe(10000)
  })
  it('未知时不虚报；待选档位与实际档位分别反馈', () => {
    expect(qualityFeedback()).toBe('播放后获取实际可用画质')
    expect(qualityFeedback('原画')).toBe('实际画质：原画')
    expect(qualityFeedback('原画', true)).toBe('上次实际：原画')
    expect(qualityFeedback('原画', true, '高清')).toBe('待播放：高清；上次实际：原画')
  })
})
