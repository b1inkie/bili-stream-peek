/** 激活只改变层级顺序，不改变画布 DOM、几何或播放器。末项始终在最上面。 */
export function bringCardToFront(order: string[], id: string): string[] {
  if (order.at(-1) === id) return order
  return [...order.filter(value => value !== id), id]
}

export function cardLayers(canvasOrder: string[], activationOrder: string[]): Map<string, number> {
  const present = new Set(canvasOrder)
  const activated = [...new Set(activationOrder)].filter(id => present.has(id))
  const raised = new Set(activated)
  const stack = [...canvasOrder.filter(id => !raised.has(id)), ...activated]
  return new Map(stack.map((id, index) => [id, 10 + index]))
}
