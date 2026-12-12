import type { AppState, Task } from './types'
import { parseYmd, ymd } from './time'

export type DueStatus = 'late' | 'today' | 'soon' | null

/** Prazo vencido, de hoje ou dos próximos dois dias (amanhã e depois de amanhã). */
export function dueStatus(t: Pick<Task, 'due'>, now = new Date()): DueStatus {
  if (!t.due) return null
  const today = ymd(now)
  if (t.due < today) return 'late'
  if (t.due === today) return 'today'
  const limit = parseYmd(today)
  limit.setDate(limit.getDate() + 2)
  return t.due <= ymd(limit) ? 'soon' : null
}

/** Pede alerta visual: prazo vencido ou de hoje. */
export const isDueAlert = (t: Pick<Task, 'due'>, now = new Date()) => {
  const d = dueStatus(t, now)
  return d === 'late' || d === 'today'
}

/** Todas as tarefas na ordem escolhida (arrastando); com a mesma posição, pela criação. */
export const sortedTasks = (s: AppState): Task[] =>
  [...s.tasks].sort((a, b) => (a.order ?? 0) - (b.order ?? 0) || (a.createdAt || 0) - (b.createdAt || 0))

/** Posição de uma tarefa nova: no fim da lista. */
export const nextTaskOrder = (s: Pick<AppState, 'tasks'>): number =>
  s.tasks.reduce((max, t) => Math.max(max, t.order ?? 0), 0) + 1
