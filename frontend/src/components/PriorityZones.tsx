import { useEffect, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import { useApp } from '../app/context'
import type { ListId, ListItem } from '../lib/types'

const ZONES = [
  { priority: true, title: 'Prioritários', empty: 'Arraste para cá o que é prioridade.' },
  { priority: false, title: 'Não prioritários', empty: 'Arraste para cá o que pode esperar.' },
]

export interface GripProps {
  'aria-label': string
  title: string
  'data-grip': string
  onPointerDown: (e: React.PointerEvent<HTMLButtonElement>) => void
  onKeyDown: (e: React.KeyboardEvent) => void
  onContextMenu: (e: React.MouseEvent) => void
}

/**
 * Itens de uma lista em dois grupos. Arrastar pela alça (mouse ou dedo) muda o grupo; com o teclado,
 * as setas para cima e para baixo fazem o mesmo.
 */
export function PriorityZones({
  list,
  items,
  row,
}: {
  list: ListId
  items: ListItem[]
  row: (item: ListItem, grip: GripProps) => ReactNode
}) {
  const { actions, dragging } = useApp()
  const rootRef = useRef<HTMLDivElement>(null)
  const stop = useRef<() => void>(() => {})
  const focusGrip = useRef<string | null>(null)
  const [over, setOver] = useState<boolean | null>(null)

  useEffect(() => () => stop.current(), [])
  useEffect(() => {
    if (!focusGrip.current) return
    rootRef.current?.querySelector<HTMLElement>(`[data-grip="${focusGrip.current}"]`)?.focus()
    focusGrip.current = null
  })

  const start = (e: React.PointerEvent<HTMLButtonElement>, id: string) => {
    if (e.pointerType === 'mouse' && e.button !== 0) return
    const el = e.currentTarget.closest<HTMLElement>('[data-item]')
    if (!el) return
    e.preventDefault()
    stop.current()
    const pid = e.pointerId
    const from = { x: e.clientX, y: e.clientY, scroll: window.scrollY }
    const at = { x: e.clientX, y: e.clientY }
    let target: boolean | null = null
    let raf = 0

    // o item acompanha o ponteiro; o grupo embaixo dele é o destino
    const update = () => {
      el.style.transform = `translate(${at.x - from.x}px,${at.y - from.y + window.scrollY - from.scroll}px)`
      const zone = document
        .elementsFromPoint(at.x, at.y)
        .filter((x) => !el.contains(x))
        .map((x) => x.closest<HTMLElement>('[data-zone]'))
        .find((z) => z && rootRef.current?.contains(z))
      target = zone ? zone.dataset.zone === 'pri' : null
      setOver(target)
    }
    // perto das bordas, a página rola
    const loop = () => {
      const h = window.innerHeight
      let dy = 0
      if (at.y < 90) dy = -Math.ceil((90 - at.y) / 5)
      else if (at.y > h - 100) dy = Math.ceil((at.y - (h - 100)) / 5)
      if (dy) {
        window.scrollBy(0, dy)
        update()
      }
      raf = requestAnimationFrame(loop)
    }
    const onMove = (ev: PointerEvent) => {
      if (ev.pointerId !== pid) return
      at.x = ev.clientX
      at.y = ev.clientY
      update()
    }
    const finish = () => {
      document.removeEventListener('pointermove', onMove)
      document.removeEventListener('pointerup', onUp)
      document.removeEventListener('pointercancel', onCancel)
      cancelAnimationFrame(raf)
      el.style.transform = ''
      el.classList.remove('dragging')
      document.body.classList.remove('no-sel')
      dragging.current = false
      stop.current = () => {}
      setOver(null)
    }
    const onUp = (ev: PointerEvent) => {
      if (ev.pointerId !== pid) return
      const to = target
      finish()
      if (to !== null) actions.setPriority(list, id, to)
    }
    const onCancel = (ev: PointerEvent) => {
      if (ev.pointerId === pid) finish()
    }

    document.addEventListener('pointermove', onMove)
    document.addEventListener('pointerup', onUp)
    document.addEventListener('pointercancel', onCancel)
    stop.current = finish
    dragging.current = true
    el.classList.add('dragging')
    document.body.classList.add('no-sel')
    raf = requestAnimationFrame(loop)
  }

  const grip = (i: ListItem): GripProps => ({
    'aria-label': `Mover ${i.title}. Arraste ou use as setas do teclado.`,
    title: 'Arraste para mudar a prioridade',
    'data-grip': i.id,
    onPointerDown: (e) => start(e, i.id),
    onKeyDown: (e) => {
      if (e.key !== 'ArrowUp' && e.key !== 'ArrowDown') return
      e.preventDefault()
      focusGrip.current = i.id
      actions.setPriority(list, i.id, e.key === 'ArrowUp')
    },
    onContextMenu: (e) => e.preventDefault(),
  })

  return (
    <div ref={rootRef}>
      {ZONES.map((z) => {
        const mine = items.filter((i) => !!i.priority === z.priority)
        return (
          <div
            key={z.title}
            className={`zone${z.priority ? ' pri' : ''}${over === z.priority ? ' drop' : ''}`}
            data-zone={z.priority ? 'pri' : 'normal'}
            role="group"
            aria-label={z.title}
          >
            <h3>{z.title}</h3>
            {mine.length ? mine.map((i) => row(i, grip(i))) : <p className="zone-empty">{z.empty}</p>}
          </div>
        )
      })}
    </div>
  )
}
