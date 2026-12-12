import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { flushSync } from 'react-dom'
import type { ReactNode } from 'react'
import { useApp } from '../app/context'

export interface SortGripProps {
  'aria-label': string
  title: string
  'data-grip': string
  onPointerDown: (e: React.PointerEvent<HTMLButtonElement>) => void
  onKeyDown: (e: React.KeyboardEvent) => void
  onContextMenu: (e: React.MouseEvent) => void
}

interface DragData {
  id: string
  el: HTMLElement
  grip: HTMLElement
  pid: number
  gx: number
  gy: number
  x: number
  y: number
  raf: number
}

/**
 * Lista que se reordena arrastando pela alça (mouse ou dedo); com o teclado, setas para cima e para
 * baixo na alça. O item arrastado acompanha o ponteiro e os outros se afastam; ao soltar, a nova
 * ordem sai em `onReorder`.
 */
export function SortableList<T extends { id: string }>({
  items,
  row,
  label,
  onReorder,
}: {
  items: T[]
  row: (item: T, grip: SortGripProps) => ReactNode
  label: (item: T) => string
  onReorder: (ids: string[]) => void
}) {
  const { dragging } = useApp()
  const listRef = useRef<HTMLDivElement>(null)
  const drag = useRef<DragData | null>(null)
  const orderRef = useRef<string[]>([])
  const focusGrip = useRef<string | null>(null)
  const itemsRef = useRef(items)
  itemsRef.current = items
  const reorderRef = useRef(onReorder)
  reorderRef.current = onReorder
  const startRef = useRef<(e: PointerEvent, grip: HTMLElement, id: string) => void>(() => {})
  const [dragOrder, setDragOrder] = useState<string[] | null>(null)
  const [dragId, setDragId] = useState<string | null>(null)

  const shown = dragOrder
    ? dragOrder.map((id) => items.find((i) => i.id === id)).filter((i): i is T => !!i)
    : items

  // O item arrastado acompanha o ponteiro: mede onde ele está e compensa com translate.
  const placeDrag = () => {
    const d = drag.current
    if (!d) return
    d.el.style.transform = 'none'
    const r = d.el.getBoundingClientRect()
    d.el.style.transform = `translate(${d.x - d.gx - r.left}px,${d.y - d.gy - r.top}px)`
  }
  useLayoutEffect(() => {
    placeDrag()
  }, [dragOrder])

  useEffect(() => {
    if (focusGrip.current) {
      listRef.current?.querySelector<HTMLElement>(`[data-grip="${focusGrip.current}"]`)?.focus()
      focusGrip.current = null
    }
  })

  useEffect(() => {
    const updateDrag = () => {
      const d = drag.current
      if (!d) return
      const list = listRef.current
      const t = document
        .elementsFromPoint(d.x, d.y)
        .map((el) => el.closest<HTMLElement>('[data-sort]'))
        .find((c) => c && c !== d.el && c.parentElement === list)
      if (t) {
        const ids = orderRef.current
        const from = ids.indexOf(d.id)
        const to = ids.indexOf(t.dataset.sort!)
        if (from >= 0 && to >= 0 && from !== to) {
          const next = [...ids]
          next.splice(from, 1)
          next.splice(to, 0, d.id)
          orderRef.current = next
          flushSync(() => setDragOrder(next))
        }
      }
      placeDrag()
    }
    // perto das bordas da tela, a página rola
    const loop = () => {
      const d = drag.current
      if (!d) return
      const h = window.innerHeight
      let dy = 0
      if (d.y < 90) dy = -Math.ceil((90 - d.y) / 5)
      else if (d.y > h - 100) dy = Math.ceil((d.y - (h - 100)) / 5)
      if (dy) {
        window.scrollBy(0, dy)
        updateDrag()
      }
      d.raf = requestAnimationFrame(loop)
    }
    const onMove = (e: PointerEvent) => {
      const d = drag.current
      if (!d || e.pointerId !== d.pid) return
      d.x = e.clientX
      d.y = e.clientY
      updateDrag()
    }
    const end = (e?: PointerEvent, cancel = false) => {
      const d = drag.current
      if (!d || (e && e.pointerId !== d.pid)) return
      drag.current = null
      cancelAnimationFrame(d.raf)
      d.el.style.transform = ''
      document.body.classList.remove('no-sel')
      try {
        d.grip.releasePointerCapture(d.pid)
      } catch {
        /* ignore */
      }
      dragging.current = false
      const ids = orderRef.current
      setDragId(null)
      setDragOrder(null)
      if (!cancel) reorderRef.current(ids)
    }
    const onCancel = (e: PointerEvent) => end(e, true)
    const start = (e: PointerEvent, grip: HTMLElement, id: string) => {
      const el = grip.closest<HTMLElement>('[data-sort]')
      if (!el) return
      e.preventDefault()
      const r = el.getBoundingClientRect()
      drag.current = {
        id,
        el,
        grip,
        pid: e.pointerId,
        gx: e.clientX - r.left,
        gy: e.clientY - r.top,
        x: e.clientX,
        y: e.clientY,
        raf: 0,
      }
      try {
        grip.setPointerCapture(e.pointerId)
      } catch {
        /* ignore */
      }
      dragging.current = true
      orderRef.current = itemsRef.current.map((i) => i.id)
      setDragOrder([...orderRef.current])
      setDragId(id)
      document.body.classList.add('no-sel')
      placeDrag()
      drag.current.raf = requestAnimationFrame(loop)
    }
    startRef.current = start
    document.addEventListener('pointermove', onMove)
    document.addEventListener('pointerup', end)
    document.addEventListener('pointercancel', onCancel)
    return () => {
      document.removeEventListener('pointermove', onMove)
      document.removeEventListener('pointerup', end)
      document.removeEventListener('pointercancel', onCancel)
      if (drag.current) {
        cancelAnimationFrame(drag.current.raf)
        document.body.classList.remove('no-sel')
        dragging.current = false
      }
    }
  }, [dragging])

  const moveByKey = (e: React.KeyboardEvent, id: string) => {
    const k = ({ ArrowUp: -1, ArrowDown: 1 } as Record<string, number>)[e.key]
    if (!k) return
    e.preventDefault()
    const ids = items.map((i) => i.id)
    const i = ids.indexOf(id)
    const j = i + k
    if (j < 0 || j >= ids.length) return
    ;[ids[i], ids[j]] = [ids[j], ids[i]]
    focusGrip.current = id
    reorderRef.current(ids)
  }

  return (
    <div ref={listRef}>
      {shown.map((item) => (
        <div
          key={item.id}
          data-sort={item.id}
          className={`sortable${dragId === item.id ? ' dragging' : ''}`}
        >
          {row(item, {
            'aria-label': `Mover ${label(item)}. Arraste ou use as setas do teclado.`,
            title: 'Arraste para mudar a ordem',
            'data-grip': item.id,
            onPointerDown: (e) => {
              if (e.pointerType === 'mouse' && e.button !== 0) return
              startRef.current(e.nativeEvent, e.currentTarget, item.id)
            },
            onKeyDown: (e) => moveByKey(e, item.id),
            onContextMenu: (e) => e.preventDefault(),
          })}
        </div>
      ))}
    </div>
  )
}
