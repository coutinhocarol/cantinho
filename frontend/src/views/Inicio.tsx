import type { ReactNode } from 'react'
import { useApp } from '../app/context'
import { Flower, IconCheck, IconNote, IconPlus } from '../components/icons'
import { MoodPicker } from '../components/MoodPicker'
import { LinkedTasks, TaskTags } from '../components/taskParts'
import { acceptsTasks, areaById, routineLabel, routineStatus, sortedAreas, taskAreas } from '../lib/areas'
import { REPEAT_LABEL, evTimeText, eventsOn, isEvDone } from '../lib/events'
import { MOOD_BACK_DAYS, MOOD_HOUR, moodDayLabel, pendingMoodDays } from '../lib/mood'
import { organizeTasks, pendingTasks } from '../lib/tasks'
import type { Area, AreaStatus, MissedEvent, Routine, Task } from '../lib/types'
import { fmtDayMonth, parseYmd, rel, ymd } from '../lib/time'

function Ring({ a, st }: { a: Area; st: AreaStatus }) {
  const r = 21
  const c = 2 * Math.PI * r
  const p = st.due ? 1 : st.progress
  const col = st.due
    ? 'var(--rose)'
    : p > 0.75
      ? 'color-mix(in srgb,var(--green) 55%,var(--rose))'
      : 'var(--green)'
  return (
    <div className="area-ring" aria-hidden="true">
      <svg viewBox="0 0 52 52">
        <circle cx="26" cy="26" r={r} fill="none" stroke="var(--track)" strokeWidth="5" />
        <circle
          cx="26"
          cy="26"
          r={r}
          fill="none"
          stroke={col}
          strokeWidth="5"
          strokeLinecap="round"
          strokeDasharray={`${(c * p).toFixed(1)} ${c.toFixed(1)}`}
        />
      </svg>
      <span className="emo">{a.emoji || '✨'}</span>
    </div>
  )
}

function StatusLine({ r, st }: { r: Routine; st: AreaStatus }) {
  if (st.invalid) return <span>Sem dias definidos</span>
  if (st.never) return <span className="late">Ainda não checada</span>
  if (st.due) {
    const r = rel(st.since!)
    return (
      <span className="late">
        {r.startsWith('há ') ? `Faz ${r.slice(3)}` : r === 'mês passado' ? 'Desde o mês passado' : `Desde ${r}`}
      </span>
    )
  }
  return (
    <span>
      Próxima {rel(st.nextAt!)}
      {r.lastDone ? `, checada ${rel(r.lastDone)}` : ''}
    </span>
  )
}

function AreaRow({ a, r, st }: { a: Area; r: Routine; st: AreaStatus }) {
  const { actions, state, setTab, setUi } = useApp()
  const open = state.tasks.filter((t) => t.areaId === a.id).length
  return (
    <div className={`area-row ${st.due ? 'due' : ''}`}>
      <Ring a={a} st={st} />
      <div className="area-txt">
        <b>{routineLabel(a, r)}</b>
        <StatusLine r={r} st={st} />
        {acceptsTasks(a) ? (
          <button
            type="button"
            className="nav-pill"
            onClick={() => {
              setUi({ tview: 'area' })
              setTab('quadro')
            }}
          >
            {`Checar suas tarefas${open ? ` (${open})` : ''}`}
          </button>
        ) : null}
      </div>
      <button
        className={`check-btn ${st.due ? '' : 'soft'}`}
        onClick={() => actions.markDone(a.id, r.id)}
        aria-label={`Checar ${routineLabel(a, r)}`}
      >
        <IconCheck />
        <span>Checar</span>
      </button>
    </div>
  )
}

function TaskRow({ t }: { t: Task }) {
  const c = useApp()
  return (
    <div className="task">
      <button
        className="tick"
        onClick={() => c.actions.toggleTask(t.id)}
        aria-label="Concluir tarefa"
      >
        <IconCheck />
      </button>
      <div className="task-body">
        <div className="task-line">
          <button className="task-title" onClick={() => c.openDialog({ kind: 'task', id: t.id })}>
            {t.title}
          </button>
          <TaskTags c={c} t={t} />
        </div>
      </div>
    </div>
  )
}

function MissedRow({ m }: { m: MissedEvent }) {
  const c = useApp()
  const tasks = c.state.tasks.filter((t) => m.taskIds.includes(t.id))
  return (
    <div className="task missed">
      <div className="task-body">
        <div className="task-line">
          <span className="task-title">{m.title}</span>
          <span className="task-tags">
            <span className="chip rose">{`${fmtDayMonth(parseYmd(m.date))}${m.allDay ? '' : ' ' + m.start}`}</span>
            {m.repeat !== 'none' ? <span className="chip">{REPEAT_LABEL[m.repeat]}</span> : null}
          </span>
        </div>
        {tasks.length ? (
          <span className="missed-note">{`Tarefa: ${tasks.map((t) => t.title).join(', ')}`}</span>
        ) : null}
      </div>
      <button
        type="button"
        className="btn danger missed-btn"
        onClick={() => c.actions.confirmMissed(m.id)}
        aria-label={`Confirmar exclusão de ${m.title}`}
      >
        Confirmar exclusão
      </button>
    </div>
  )
}

function InfoButton({ text }: { text: string }) {
  const { showInfo } = useApp()
  return (
    <button
      type="button"
      className="info-btn"
      aria-label="Regra desta lista"
      onClick={(e) => showInfo(e.currentTarget, text)}
    >
      i
    </button>
  )
}

const Count = ({ n }: { n: number }) => <span className={`count${n ? '' : ' g'}`}>{n}</span>

export function Inicio() {
  const c = useApp()
  const { state, actions, openDialog, setTab, setUi } = c
  const now = Date.now()
  const areas = sortedAreas(state).flatMap((a) =>
    a.routines.map((r) => ({ a, r, st: routineStatus(r, now) })),
  )
  const due = areas.filter((x) => x.st.due).sort((x, y) => (x.st.since || 0) - (y.st.since || 0))
  const pend = pendingTasks(state)
  const org = organizeTasks(state)
  const openCount = state.tasks.length
  const byDue = (x: Task, y: Task) => (x.due || '9').localeCompare(y.due || '9')
  const orgOrdered = [
    ...sortedAreas(state).flatMap((a) => org.filter((t) => t.areaId === a.id).sort(byDue)),
    ...org.filter((t) => !areaById(state, t.areaId)).sort(byDue), // tarefas sem área, no fim
  ]
  const orgList = [
    ...orgOrdered.filter((t) => t.quad === 'agendar'),
    ...orgOrdered.filter((t) => !t.quad),
  ]
  const tk = ymd(new Date())
  const evPend = eventsOn(state, tk).filter((e) => !isEvDone(e, tk))
  const missed = [...state.missed].sort((x, y) => x.date.localeCompare(y.date))
  const reprioPending = openCount > 0 && state.reprioDate !== tk
  const moodDays = pendingMoodDays(state)
  const hr = new Date().getHours()
  const hi = hr < 12 ? 'Bom dia' : hr < 18 ? 'Boa tarde' : 'Boa noite'

  let tasksNode: ReactNode
  if (!pend.length) tasksNode = <p className="sub">Nenhuma tarefa pendente.</p>
  else {
    const aPos = Object.fromEntries(sortedAreas(state).map((a, i) => [a.id, i]))
    const qRank = (q: Task['quad']) => (q === 'fazer' ? 0 : q === 'delegar' ? 1 : 2)
    const ordered = [...pend].sort(
      (x, y) =>
        (x.due || '9').localeCompare(y.due || '9') ||
        qRank(x.quad) - qRank(y.quad) ||
        (aPos[x.areaId] ?? 1e9) - (aPos[y.areaId] ?? 1e9) ||
        (x.createdAt || 0) - (y.createdAt || 0),
    )
    tasksNode = (
      <div>
        {ordered.map((t) => (
          <TaskRow key={t.id} t={t} />
        ))}
      </div>
    )
  }

  const allClear =
    state.areas.length > 0 &&
    !evPend.length &&
    !due.length &&
    !pend.length &&
    !org.length &&
    !missed.length &&
    !reprioPending &&
    !moodDays.length

  const areasNode = !state.areas.length ? (
    <div className="empty">
      <Flower />
      <strong>Nenhuma área ainda</strong>
      <p>
        Áreas são partes da sua rotina que pedem atenção de tempos em tempos, como a limpeza da casa
        a cada 3 dias, a organização financeira a cada 30 dias ou o estudo para uma matéria da
        faculdade toda sexta às 7h.
      </p>
      <button className="btn primary" onClick={actions.addExamples}>
        Usar exemplos
      </button>{' '}
      <button className="btn" onClick={() => openDialog({ kind: 'area', id: null })}>
        Criar área
      </button>
    </div>
  ) : due.length ? (
    due.map((x) => <AreaRow key={x.r.id} a={x.a} r={x.r} st={x.st} />)
  ) : (
    <p className="sub">Todas as áreas estão em dia.</p>
  )

  const evNode = evPend.length ? (
    <div>
      {evPend.map((e) => (
        <div className="task" key={e.id}>
          <button
            className="tick"
            onClick={() => actions.completeEvent(e.id, tk)}
            aria-label="Concluir compromisso"
          >
            <IconCheck />
          </button>
          <div className="task-body">
            <div className="task-line">
              <button
                className="task-title"
                onClick={() => openDialog({ kind: 'event', id: e.id })}
              >
                {e.title}
              </button>
              <span className="task-tags">
                {e.allDay ? null : <span className="chip accent">{evTimeText(e)}</span>}
                {e.repeat && e.repeat !== 'none' ? (
                  <span className="chip">{REPEAT_LABEL[e.repeat]}</span>
                ) : null}
                {e.notes ? (
                  <span className="chip" title="Tem nota" aria-label="Tem nota">
                    <IconNote />
                  </span>
                ) : null}
              </span>
            </div>
            <LinkedTasks c={c} eventId={e.id} />
          </div>
        </div>
      ))}
    </div>
  ) : (
    <p className="sub">Nenhum compromisso para hoje.</p>
  )

  // o dia esquecido há mais tempo vem primeiro; ao preencher, aparece o seguinte
  const moodNode = moodDays.length ? (
    <div className="mood-sec">
      <div className="sec-head">
        <h2>Como foi seu dia</h2>
        <Count n={moodDays.length} />
        <InfoButton
          text={`Uma vez por dia, a partir das ${MOOD_HOUR}h, escolha o emoji que combina com o seu dia. Um dia esquecido continua aqui por até ${MOOD_BACK_DAYS} dias, do mais antigo ao mais novo. O histórico fica na aba Humor.`}
        />
      </div>
      <div className="area-row due mood-row">
        <div className="area-txt">
          <b>Preencher o dia</b>
          <span className="late">{moodDayLabel(moodDays[0])}</span>
        </div>
        <MoodPicker date={moodDays[0]} />
      </div>
    </div>
  ) : null

  return (
    <>
      <div className="hello">
        <div>
          <h1>{hi}!</h1>
        </div>
        {taskAreas(state).length ? (
          <button className="btn primary" onClick={() => openDialog({ kind: 'task', id: null })}>
            <IconPlus />
            Nova tarefa
          </button>
        ) : null}
      </div>
      <div className="home-wrap">
        <div className="home-main">
          {moodNode}
          {allClear ? (
            <div className="empty all-ok">
              <Flower className="flower g" />
              <strong>Tudo certo por hoje</strong>
              <p>Pode descansar um pouco. Compromissos, tarefas e áreas estão em dia.</p>
            </div>
          ) : (
            <div className="home-grid">
              <div className="hg-hoje">
                <div className="sec-head">
                  <h2>Compromissos de hoje</h2>
                  <Count n={evPend.length} />
                  <InfoButton text="Mostra os compromissos que acontecem hoje e ainda não foram marcados como feitos. As tarefas ligadas a cada um aparecem embaixo dele. Os de amanhã em diante ficam só no Calendário." />
                </div>
                {evNode}
              </div>
              <>
                <div className="hg-reprio">
                  <div className="sec-head">
                    <h2>Repriorizar tarefas</h2>
                    <Count n={reprioPending ? 1 : 0} />
                    <InfoButton text="Todo dia, revise a matriz de priorização: o que mudou de quadrante, o que já pode ser eliminado. Toque em Checar depois de revisar; amanhã a pendência volta. Só aparece quando há tarefas em aberto." />
                  </div>
                  {!openCount ? (
                    <p className="sub">Nenhuma tarefa para repriorizar.</p>
                  ) : reprioPending ? (
                    <div className="area-row due">
                      <div className="area-txt">
                        <b>Revisar a matriz de priorização</b>
                        <span className="late">Para hoje</span>
                        <button
                          type="button"
                          className="nav-pill"
                          onClick={() => {
                            setUi({ tview: 'matriz' })
                            setTab('quadro')
                          }}
                        >
                          Abrir matriz
                        </button>
                      </div>
                      <button
                        type="button"
                        className="check-btn"
                        onClick={actions.doneReprio}
                        aria-label="Checar repriorização"
                      >
                        <IconCheck />
                        <span>Checar</span>
                      </button>
                    </div>
                  ) : (
                    <p className="sub">Tarefas repriorizadas hoje.</p>
                  )}
                </div>
                <div className="hg-pend">
                  <div className="sec-head">
                    <h2>Tarefas pendentes</h2>
                    <Count n={pend.length} />
                    <InfoButton text="Mostra as tarefas dos quadrantes Fazer e Simplificar e também qualquer tarefa com prazo vencido ou até depois de amanhã, em qualquer quadrante. Prazo vencido ou de hoje ganha o alerta ⚠️. Ordem: pelo prazo (sem prazo por último) e, com o mesmo prazo, Fazer, depois Simplificar, depois os demais quadrantes." />
                  </div>
                  {tasksNode}
                </div>
                <div className="missed-sec hg-missed">
                  <div className="sec-head">
                    <h2>Compromissos que ficaram pra trás</h2>
                    <Count n={missed.length} />
                    <InfoButton text="Compromissos cujo dia passou sem serem marcados como feitos. O sistema os tirou do calendário (num compromisso que se repete, só aquele dia; a série continua). Confirme a exclusão de cada um depois de decidir o que fazer: se ainda vale, crie de novo no Calendário." />
                  </div>
                  {missed.length ? (
                    <div className="missed-list">
                      {missed.map((m) => (
                        <MissedRow key={m.id} m={m} />
                      ))}
                    </div>
                  ) : (
                    <p className="sub">Nenhum compromisso ficou pra trás.</p>
                  )}
                </div>
              </>
              <div>
                <div className="sec-head">
                  <h2>Áreas para olhar</h2>
                  <Count n={due.length} />
                  <InfoButton text="Mostra as rotinas das áreas que já venceram: passaram os dias combinados desde a última checagem, ou chegou o dia e o horário da semana. A pendente há mais tempo vem primeiro. Checar recomeça a contagem." />
                </div>
                {areasNode}
              </div>
              <div>
                <div className="sec-head">
                  <h2>Tarefas a organizar</h2>
                  <Count n={org.length} />
                  <InfoButton text="Mostra as tarefas sem classificação e as do quadrante Agendar que ainda não estão ligadas a um compromisso do calendário (as que já têm prazo próximo vão para Tarefas pendentes)." />
                </div>
                {org.length ? (
                  <div>
                    {orgList.map((t) => (
                      <TaskRow key={t.id} t={t} />
                    ))}
                  </div>
                ) : (
                  <p className="sub">Nada para organizar.</p>
                )}
              </div>
            </div>
          )}
        </div>
      </div>
    </>
  )
}
