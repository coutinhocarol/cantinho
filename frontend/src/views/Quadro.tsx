import { useState } from 'react'
import { useApp } from '../app/context'
import { Flower, IconCheck, IconPlus } from '../components/icons'
import { TaskTags } from '../components/taskParts'
import { areaById, areaDue, taskAreas } from '../lib/areas'
import { sortedTasks } from '../lib/tasks'
import type { Task } from '../lib/types'

function Board() {
  const c = useApp()
  const { state, commit } = c
  const areas = taskAreas(state)
  const now = Date.now()
  const [dragId, setDragId] = useState<string | null>(null)
  const [overCol, setOverCol] = useState<string | null>(null)
  const endDrag = () => {
    setDragId(null)
    setOverCol(null)
  }
  // tarefas cuja área foi excluída continuam existindo, numa coluna "Sem área"
  const orphan = state.tasks.some((t) => !areaById(state, t.areaId))
  const cols = [
    ...areas.map((a) => ({ id: a.id, name: a.name, emoji: a.emoji || '', st: { due: areaDue(a, now) } })),
    ...(orphan ? [{ id: '', name: 'Sem área', emoji: '', st: null }] : []),
  ]
  const inCol = (t: Task, id: string) => (id ? t.areaId === id : !areaById(state, t.areaId))

  return (
    <div className="board">
      {cols.map((col) => {
        const open = sortedTasks(state).filter((t) => inCol(t, col.id))
        return (
          <div
            key={col.id || 'sem-area'}
            className={`col${overCol === col.id ? ' drop' : ''}`}
            data-col={col.id}
            onDragOver={(e) => {
              if (!dragId) return
              e.preventDefault()
              const from = state.tasks.find((t) => t.id === dragId)
              setOverCol(from && inCol(from, col.id) ? null : col.id)
            }}
            onDrop={(e) => {
              if (!dragId) return
              e.preventDefault()
              const id = dragId
              endDrag()
              const t = state.tasks.find((x) => x.id === id)
              if (!t || inCol(t, col.id)) return
              commit((d) => {
                d.tasks.find((x) => x.id === id)!.areaId = col.id
              })
            }}
          >
            <div className="col-head">
              {col.st ? <span className="tw:text-[18px]">{col.emoji}</span> : null}
              <b>{col.name}</b>
              {col.st ? (
                col.st.due ? (
                  <span className="chip rose">Para olhar</span>
                ) : (
                  <span className="chip green">Em dia</span>
                )
              ) : null}
            </div>
            <div className="col-list">
              {open.length || col.st?.due ? (
                open.map((t) => (
                  <div
                    key={t.id}
                    className={`card ${dragId === t.id ? 'dragging' : ''}`}
                    draggable
                    data-task={t.id}
                    onDragStart={(e) => {
                      setDragId(t.id)
                      e.dataTransfer.effectAllowed = 'move'
                      try {
                        e.dataTransfer.setData('text/plain', t.id)
                      } catch {
                        /* ignore */
                      }
                    }}
                    onDragEnd={endDrag}
                  >
                    <TaskTags c={c} t={t} />
                    <div className="card-row">
                      <button
                        className="tick"
                        onClick={() => c.actions.toggleTask(t.id)}
                        aria-label="Concluir tarefa"
                      >
                        <IconCheck />
                      </button>
                      <div className="task-body">
                        <button
                          className="task-title"
                          onClick={() => c.openDialog({ kind: 'task', id: t.id })}
                        >
                          {t.title}
                        </button>
                      </div>
                    </div>
                  </div>
                ))
              ) : (
                <div className="col-ok">
                  <Flower className="flower sm g" />
                  <b>Tudo tranquilo por aqui</b>
                  <span>Nada pra fazer nessa área agora. Pode respirar fundo.</span>
                </div>
              )}
            </div>
          </div>
        )
      })}
    </div>
  )
}

export function Quadro() {
  const { state, setTab, openDialog } = useApp()
  const areas = taskAreas(state)
  const hasOrphans = state.tasks.some((t) => !areaById(state, t.areaId))
  return (
    <>
      <div className="board-head">
        <div>
          <h1>Tarefas</h1>
        </div>
        {areas.length ? (
          <button className="btn primary" onClick={() => openDialog({ kind: 'task', id: null })}>
            <IconPlus />
            Nova tarefa
          </button>
        ) : null}
      </div>
      {!areas.length && !hasOrphans ? (
        <div className="empty">
          <Flower />
          {state.areas.length ? (
            <>
              <strong>Nenhuma área aceita tarefas</strong>
              <p>
                Ao editar uma área, ligue a opção Aceita tarefas para ela virar uma coluna aqui.
              </p>
            </>
          ) : (
            <>
              <strong>As tarefas aparecem quando houver áreas</strong>
              <p>Cada área cadastrada vira uma coluna aqui.</p>
            </>
          )}
          <button className="btn primary" onClick={() => setTab('areas')}>
            Ir para Áreas
          </button>
        </div>
      ) : (
        <Board />
      )}
    </>
  )
}
