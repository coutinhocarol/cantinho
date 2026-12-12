import type { ReactNode } from 'react'
import type { AppCtx } from '../app/context'
import { areaById } from '../lib/areas'
import { eventById } from '../lib/events'
import { dueStatus } from '../lib/tasks'
import type { Task } from '../lib/types'
import { fmtDayMonth, parseYmd } from '../lib/time'
import { IconAlert, IconHourglass, IconLink, IconNote } from './icons'

type Ctx = Pick<AppCtx, 'state' | 'openDialog'>

/** Compromisso ligado à tarefa, se houver. */
export function linkChip(c: Ctx, t: Task): ReactNode | null {
  const e = t.eventId ? eventById(c.state, t.eventId) : null
  if (e) {
    return (
      <button
        type="button"
        className="chip chip-btn"
        title={`Compromisso: ${e.title}. Toque para trocar.`}
        onClick={() => c.openDialog({ kind: 'schedule', taskId: t.id })}
      >
        <IconLink />
        {`${fmtDayMonth(parseYmd(e.date))}${e.allDay ? '' : ' ' + e.start}`}
      </button>
    )
  }
  return null
}

/** Texto do alerta de prazo: só para prazo vencido ou de hoje. */
export function dueAlertText(t: Pick<Task, 'due'>): string | null {
  const st = dueStatus(t)
  if (st === 'late') return `Atrasada · ${fmtDayMonth(parseYmd(t.due))}`
  if (st === 'today') return 'Vence hoje'
  return null
}

/** Alerta de prazo em texto corrido (sem chip), para linhas dentro de botões. */
export function DueAlertInline({ t }: { t: Pick<Task, 'due'> }) {
  const text = dueAlertText(t)
  return text ? (
    <b className="alert-inline">
      <IconAlert />
      {text}
    </b>
  ) : null
}

/**
 * Prazo da tarefa. Vencido ou de hoje vira o alerta (o mesmo em qualquer tela onde a tarefa
 * aparece); amanhã e depois de amanhã mantêm a etiqueta comum.
 */
export function dueTag(t: Task): ReactNode | null {
  if (!t.due) return null
  const txt = fmtDayMonth(parseYmd(t.due))
  const alert = dueAlertText(t)
  if (alert)
    return (
      <span className="chip alert" title={dueStatus(t) === 'late' ? `Atrasada, prazo ${txt}` : 'Prazo hoje'}>
        <IconAlert />
        {alert}
      </span>
    )
  return (
    <span className="chip" title={`Prazo ${txt}`}>
      <IconHourglass />
      {txt}
    </span>
  )
}

export const notesTag = (t: Task): ReactNode | null =>
  t.notes ? (
    <span className="chip" title="Tem nota" aria-label="Tem nota">
      <IconNote />
    </span>
  ) : null

export function TaskTags({ c, t, showArea }: { c: Ctx; t: Task; showArea?: boolean }) {
  const a = showArea ? areaById(c.state, t.areaId) : undefined
  return (
    <span className="task-tags">
      {a ? <span className="chip">{`${a.emoji || ''} ${a.name}`.trim()}</span> : null}
      {linkChip(c, t)}
      {dueTag(t)}
      {notesTag(t)}
    </span>
  )
}

/** Tarefas ligadas a um compromisso, com o mesmo alerta de prazo das demais telas. */
export function LinkedTasks({ c, eventId }: { c: Ctx; eventId: string }) {
  const tasks = c.state.tasks.filter((t) => t.eventId === eventId)
  if (!tasks.length) return null
  return (
    <span className="linked-tasks">
      {tasks.map((t) => (
        <span className="linked-task" key={t.id}>
          <button
            type="button"
            className="linked-title"
            onClick={() => c.openDialog({ kind: 'task', id: t.id })}
          >
            <IconLink />
            {t.title}
          </button>
          {dueTag(t)}
        </span>
      ))}
    </span>
  )
}
