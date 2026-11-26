import { useState } from 'react'
import { useApp } from '../app/context'
import { MoodPicker } from '../components/MoodPicker'
import { IconChevL, IconChevR } from '../components/icons'
import {
  MOODS,
  MOOD_BACK_DAYS,
  MOOD_HOUR,
  canFillMood,
  moodDayLabel,
  moodOf,
  pendingMoodDays,
} from '../lib/mood'
import { WD, capitalize, ymd } from '../lib/time'

export function Humor() {
  const { state } = useApp()
  const now = new Date()
  const today = ymd(now)
  const [picked, setPicked] = useState<string | null>(null)
  const [month, setMonth] = useState({ y: now.getFullYear(), m: now.getMonth() })
  // sem escolha, mostra o dia pendente mais antigo (ou hoje)
  const sel = picked ?? pendingMoodDays(state, now)[0] ?? today
  const selMood = moodOf(state, sel)
  const open = canFillMood(state, sel, now)

  const first = new Date(month.y, month.m, 1)
  const total = new Date(month.y, month.m + 1, 0).getDate()
  const days = Array.from({ length: total }, (_, i) => ymd(new Date(month.y, month.m, i + 1)))
  const blanks = first.getDay()
  const tail = (7 - ((blanks + total) % 7)) % 7
  const title = capitalize(first.toLocaleDateString('pt-BR', { month: 'long', year: 'numeric' }))
  const go = (delta: number) => {
    const d = new Date(month.y, month.m + delta, 1)
    setMonth({ y: d.getFullYear(), m: d.getMonth() })
  }

  let status: string
  if (selMood) status = `${selMood.emoji} ${selMood.label}`
  else if (open) status = 'Como foi seu dia?'
  else if (sel === today) status = `Disponível a partir das ${MOOD_HOUR}h`
  else status = `Sem registro. Só dá para preencher até ${MOOD_BACK_DAYS} dias depois.`

  return (
    <>
      <div className="board-head">
        <div>
          <h1>Humor</h1>
        </div>
      </div>
      <div className="mood-wrap">
        <div className={`area-row mood-row${open ? ' due' : ''}`}>
          <div className="area-txt">
            <b>{moodDayLabel(sel, now)}</b>
            <span>{status}</span>
          </div>
          {open ? <MoodPicker date={sel} /> : null}
        </div>

        <div>
          <div className="cal-bar">
            <span className="cal-title">{title}</span>
            <button type="button" className="cal-nav" aria-label="Mês anterior" onClick={() => go(-1)}>
              <IconChevL />
            </button>
            <button type="button" className="cal-nav" aria-label="Próximo mês" onClick={() => go(1)}>
              <IconChevR />
            </button>
          </div>
          <div className="cal">
            <div className="cal-head">
              {WD.map((d) => (
                <div key={d}>{d}</div>
              ))}
            </div>
            <div className="cal-grid">
              {Array.from({ length: blanks }, (_, i) => (
                <div key={`b${i}`} className="mood-day out" />
              ))}
              {days.map((k) => {
                const m = moodOf(state, k)
                const date = `${k.slice(8)}/${k.slice(5, 7)}`
                return (
                  <button
                    key={k}
                    type="button"
                    className={`mood-day${k === today ? ' today' : ''}${m ? ` m-${m.id}` : ''}`}
                    aria-label={m ? `${date}: ${m.label}` : date}
                    aria-pressed={k === sel}
                    disabled={k > today}
                    onClick={() => setPicked(k)}
                  >
                    <span className="mood-num">{Number(k.slice(8))}</span>
                    <span className="mood-emo" aria-hidden="true">
                      {m?.emoji}
                    </span>
                  </button>
                )
              })}
              {Array.from({ length: tail }, (_, i) => (
                <div key={`t${i}`} className="mood-day out" />
              ))}
            </div>
          </div>
          <div className="mood-sum" aria-label="Resumo do mês">
            {MOODS.map((m) => (
              <span className={`chip m-${m.id}`} key={m.id}>
                {`${m.emoji} ${m.label}: ${days.filter((k) => moodOf(state, k)?.id === m.id).length}`}
              </span>
            ))}
          </div>
        </div>
      </div>
    </>
  )
}
