import { describe, expect, it } from 'vitest'
import { bringCardToFront, cardLayers } from '../src/shared/card-layers'

describe('激活卡片置顶', () => {
  it('任一侧栏目标都比其他卡片高，不因原始索引与激活次序相等而重叠', () => {
    const canvas = ['6', '7', '8', '9', '10']
    let order: string[] = []
    for (const id of ['10', '6', '8', '7', '6', '9', '10']) {
      order = bringCardToFront(order, id)
      const layers = cardLayers(canvas, order)
      const active = layers.get(id)!
      for (const other of canvas.filter(value => value !== id)) expect(active).toBeGreaterThan(layers.get(other)!)
      expect(new Set(layers.values()).size).toBe(canvas.length)
      expect(canvas).toEqual(['6', '7', '8', '9', '10'])
    }
  })
  it('已经在最上层则不更新，删除的激活记录不占层级，新卡片也低于当前激活卡片', () => {
    const order = ['8', '7', '6']
    expect(bringCardToFront(order, '6')).toBe(order)
    expect(bringCardToFront(order, '7')).toEqual(['8', '6', '7'])
    const layers = cardLayers(['6', '7', '9'], ['deleted', ...order])
    expect([...layers]).toEqual([['9', 10], ['7', 11], ['6', 12]])
    expect(cardLayers([], ['deleted']).size).toBe(0)
  })
})
