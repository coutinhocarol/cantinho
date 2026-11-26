import { useApp } from '../app/context'
import { MOODS } from '../lib/mood'

/** Os três emojis: um toque registra como foi o dia. */
export function MoodPicker({ date }: { date: string }) {
  const { actions } = useApp()
  return (
    <div className="mood-opts" role="group" aria-label="Como foi o dia">
      {MOODS.map((m) => (
        <button
          key={m.id}
          type="button"
          className="mood-btn"
          aria-label={m.label}
          title={m.label}
          onClick={() => actions.setMood(date, m.id)}
        >
          <span aria-hidden="true">{m.emoji}</span>
        </button>
      ))}
    </div>
  )
}
