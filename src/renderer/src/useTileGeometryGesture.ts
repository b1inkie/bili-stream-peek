import { useEffect, useRef, type PointerEvent as ReactPointerEvent } from 'react'
import type { Geometry, GeometryIntent } from '../../shared/collision-layout'
import { useBoard } from './store'

interface Gesture {
  pointerId: number; handle: HTMLElement; startX: number; startY: number
  geometry: Geometry; intent: GeometryIntent; latest: Geometry; frame: number
}

/** 避免重叠模式使用捕获式指针操作，防止Rnd内部位置覆盖求解器的受限位置。 */
export function useTileGeometryGesture(id: string, onFocus: () => void) {
  const current = useRef<Gesture | null>(null)
  const finish = (commit: boolean) => {
    const gesture = current.current
    if (!gesture) return
    current.current = null
    cancelAnimationFrame(gesture.frame)
    if (commit) {
      useBoard.getState().previewGeometry(id, gesture.latest)
      useBoard.getState().endGeometry(id)
    } else useBoard.getState().cancelGeometry()
    if (gesture.handle.hasPointerCapture(gesture.pointerId)) gesture.handle.releasePointerCapture(gesture.pointerId)
  }
  useEffect(() => {
    const cancel = () => finish(false)
    const escape = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && current.current) { event.preventDefault(); event.stopPropagation(); cancel() }
    }
    const hidden = () => { if (document.hidden) cancel() }
    window.addEventListener('blur', cancel)
    document.addEventListener('keydown', escape, true)
    document.addEventListener('visibilitychange', hidden)
    return () => {
      cancel()
      window.removeEventListener('blur', cancel)
      document.removeEventListener('keydown', escape, true)
      document.removeEventListener('visibilitychange', hidden)
    }
  }, [id])
  return {
    onPointerDown(event: ReactPointerEvent<HTMLElement>, intent: GeometryIntent) {
      const state = useBoard.getState()
      if (!state.avoidOverlap || current.current || event.button !== 0 || !event.isPrimary) return
      if (intent === 'drag' && event.target instanceof Element && event.target.closest('button,input,[role="combobox"]')) return
      onFocus()
      if (!state.beginGeometry(id, intent)) return
      const room = useBoard.getState().geometryGesture!.snapshot.find(room => room.id === id)!
      event.preventDefault(); event.stopPropagation()
      current.current = { pointerId: event.pointerId, handle: event.currentTarget, startX: event.clientX, startY: event.clientY, geometry: room, latest: room, intent, frame: 0 }
      event.currentTarget.setPointerCapture(event.pointerId)
    },
    onPointerMove(event: ReactPointerEvent<HTMLElement>) {
      const gesture = current.current
      if (!gesture || event.pointerId !== gesture.pointerId) return
      if (useBoard.getState().geometryGesture?.id !== id) { finish(false); return }
      const dx = event.clientX - gesture.startX, dy = event.clientY - gesture.startY
      const start = gesture.geometry, lower = gesture.intent.toLowerCase()
      gesture.latest = gesture.intent === 'drag' ? { ...start, x: start.x + dx, y: start.y + dy } : {
        x: lower.includes('left') ? start.x + dx : start.x,
        y: lower.includes('top') ? start.y + dy : start.y,
        width: start.width + (lower.includes('left') ? -dx : lower.includes('right') ? dx : 0),
        height: start.height + (lower.includes('top') ? -dy : lower.includes('bottom') ? dy : 0)
      }
      if (!gesture.frame) gesture.frame = requestAnimationFrame(() => {
        gesture.frame = 0
        useBoard.getState().previewGeometry(id, gesture.latest)
      })
    },
    onPointerUp(event: ReactPointerEvent<HTMLElement>) {
      if (current.current?.pointerId === event.pointerId) finish(true)
    },
    onPointerCancel() { finish(false) },
    onLostPointerCapture() { finish(false) }
  }
}
