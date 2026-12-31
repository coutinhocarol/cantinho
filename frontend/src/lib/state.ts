import type { AppState, ListId, Period } from './types'
import { pruneEvents, eventById } from './events'

const LIST_IDS: ListId[] = ['indicacoes', 'hobbies', 'compras']

/** JSON com chaves ordenadas: compara estados sem depender da ordem das chaves. */
export function stable(v: unknown): string {
  return JSON.stringify(v, (_k, val) =>
    val && typeof val === 'object' && !Array.isArray(val)
      ? Object.fromEntries(Object.entries(val).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)))
      : val,
  )
}

/**
 * Junta, item a item (pelo id), o que mudou NESTE aparelho desde a última vez que ele sincronizou (`base` → `local`)
 * com o que a conta tem agora (`remote`). Mudança só de um lado vale; mudança dos dois lados fica com a daqui;
 * apagar vale se o outro lado não mexeu no item. Assim nada que outro aparelho salvou é perdido, nem volta o que foi apagado.
 */
export function mergeStates(base: AppState, local: AppState, remote: AppState): AppState {
  const same = (a: unknown, b: unknown) => stable(a) === stable(b)
  const byId = <T extends { id: string }>(xs: T[] | undefined) => new Map((xs ?? []).map((x) => [x.id, x]))
  function mergeById<T extends { id: string }>(b0: T[] | undefined, l0: T[] | undefined, r0: T[] | undefined): T[] {
    const b = byId(b0)
    const l = byId(l0)
    const r = byId(r0)
    const out: T[] = []
    for (const ri of r.values()) {
      const bi = b.get(ri.id)
      const li = l.get(ri.id)
      if (!li) {
        if (!(bi && same(ri, bi))) out.push(ri) // apagado aqui: só some se lá ninguém mexeu
      } else if (!bi || !same(li, bi)) out.push(li) // criado ou editado aqui
      else out.push(ri) // intacto aqui: vale o da conta
    }
    for (const li of l.values()) {
      if (r.has(li.id)) continue
      const bi = b.get(li.id)
      if (!bi || !same(li, bi)) out.push(li) // criado aqui (ou editado aqui e apagado lá)
    }
    return out
  }
  const out: AppState = JSON.parse(JSON.stringify(remote))
  out.areas = mergeById(base.areas, local.areas, remote.areas)
  out.tasks = mergeById(base.tasks, local.tasks, remote.tasks)
  out.events = mergeById(base.events, local.events, remote.events)
  out.notes = mergeById(base.notes, local.notes, remote.notes)
  out.missed = mergeById(base.missed, local.missed, remote.missed)
  out.lists = {} as AppState['lists']
  LIST_IDS.forEach((k) => {
    out.lists[k] = mergeById(base.lists?.[k], local.lists?.[k], remote.lists?.[k])
  })
  // ligações que ficaram sem destino depois da junção
  const areaIds = new Set(out.areas.map((a) => a.id))
  const eventIds = new Set(out.events.map((e) => e.id))
  out.tasks.forEach((t) => {
    if (t.areaId && !areaIds.has(t.areaId)) t.areaId = ''
    if (t.eventId && !eventIds.has(t.eventId)) delete t.eventId
  })
  return out
}

export const emptyState = (): AppState => ({
  v: 1,
  areas: [],
  tasks: [],
  events: [],
  lists: { indicacoes: [], hobbies: [], compras: [] },
  notes: [],
  missed: [],
})

/**
 * Corrige dados antigos/inconsistentes e faz a "virada do dia".
 * Muta o estado recebido e devolve `true` se algo mudou.
 */
export function normalize(s: AppState, now = new Date()): boolean {
  let ch = false
  if (!Array.isArray(s.events)) s.events = []
  if (!s.lists || typeof s.lists !== 'object') s.lists = {} as AppState['lists']
  LIST_IDS.forEach((k) => {
    if (!Array.isArray(s.lists[k])) s.lists[k] = []
  })
  if (!Array.isArray(s.notes)) s.notes = []
  if (!Array.isArray(s.missed)) s.missed = []
  // o humor saiu do app: descarta o que sobrou dele em dados antigos
  if ('moods' in s) {
    delete (s as unknown as Record<string, unknown>).moods
    ch = true
  }
  // a matriz de priorização saiu do app: descarta o que sobrou dela em dados antigos
  if ('reprioDate' in s) {
    delete (s as unknown as Record<string, unknown>).reprioDate
    ch = true
  }
  const before = s.events.length
  s.events = s.events.filter(
    (e) => !((!e.repeat || e.repeat === 'none') && (e.doneDates || []).includes(e.date)),
  )
  if (s.events.length !== before) ch = true
  if (pruneEvents(s, now)) ch = true
  ;(s.tasks || []).forEach((t) => {
    if ('quad' in t) {
      delete (t as unknown as Record<string, unknown>).quad
      ch = true
    }
    if (t.eventId && !eventById(s, t.eventId)) {
      delete t.eventId
      ch = true
    }
  })
  s.areas.forEach((a) => {
    if (!Array.isArray(a.routines)) {
      // áreas antigas tinham uma única periodicidade, guardada na própria área
      const old = a as unknown as Record<string, any>
      a.routines = [
        {
          id: a.id,
          name: '',
          period: old.period ?? { type: 'interval', every: 7, unit: 'days' },
          lastDone: old.lastDone ?? null,
          history: old.history ?? [],
          createdAt: old.createdAt ?? Date.now(),
          ...(old.forceDue ? { forceDue: old.forceDue } : {}),
        },
      ]
      for (const k of ['period', 'lastDone', 'history', 'forceDue']) delete old[k]
      ch = true
    }
    a.routines.forEach((r) => {
      // dados antigos podem ter períodos que já não existem
      const p = (r.period || {}) as unknown as Record<string, unknown>
      if (p.type === 'monthly') {
        r.period = { type: 'interval', every: 30, unit: 'days' }
        ch = true
      } else if (p.type === 'interval' && p.unit !== 'days') {
        const every = Number(p.every)
        const d = p.unit === 'weeks' ? 7 * every : Math.ceil(every / 24)
        r.period = { type: 'interval', every: Math.max(1, d), unit: 'days' } as Period
        ch = true
      }
    })
  })
  return ch
}

export const hasData = (st: AppState | null | undefined): boolean =>
  !!st &&
  !!(
    (st.areas || []).length ||
    (st.tasks || []).length ||
    (st.events || []).length ||
    (st.notes || []).length ||
    Object.values(st.lists || {}).some((a) => (a || []).length)
  )

/** Junta o que existia só neste aparelho com o que já está na conta. */
export function mergeLocalInto(remote: AppState, local: AppState): AppState {
  const out: AppState = JSON.parse(JSON.stringify(remote))
  const ids = (a: { id: string }[] | undefined) => new Set((a || []).map((x) => x.id))
  for (const k of ['areas', 'tasks', 'events'] as const) {
    const arr = (out[k] ?? []) as { id: string }[]
    Object.assign(out, { [k]: arr })
    const have = ids(arr)
    ;((local[k] || []) as { id: string }[]).forEach((x) => {
      if (!have.has(x.id)) arr.push(x)
    })
  }
  out.notes = out.notes || []
  const haveNotes = ids(out.notes)
  ;(local.notes || []).forEach((x) => {
    if (!haveNotes.has(x.id)) out.notes.push(x)
  })
  out.missed = out.missed || []
  const haveMissed = ids(out.missed)
  ;(local.missed || []).forEach((x) => {
    if (!haveMissed.has(x.id)) out.missed.push(x)
  })
  out.lists = out.lists || ({} as AppState['lists'])
  LIST_IDS.forEach((k) => {
    out.lists[k] = out.lists[k] || []
    const have = ids(out.lists[k])
    ;((local.lists || {})[k] || []).forEach((x) => {
      if (!have.has(x.id)) out.lists[k].push(x)
    })
  })
  return out
}
