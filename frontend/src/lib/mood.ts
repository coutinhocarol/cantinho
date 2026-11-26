import type { AppState, MoodId } from './types'
import { capitalize, parseYmd, ymd } from './time'

export const MOODS: { id: MoodId; emoji: string; label: string }[] = [
  { id: 'bom', emoji: '😊', label: 'Bom' },
  { id: 'medio', emoji: '😐', label: 'Mais ou menos' },
  { id: 'ruim', emoji: '😞', label: 'Ruim' },
]

/** Hora a partir da qual o dia de hoje pode ser preenchido (fim do dia). */
export const MOOD_HOUR = 20
/** Quantos dias para trás um dia esquecido ainda pode ser preenchido. */
export const MOOD_BACK_DAYS = 7

export const moodOf = (s: AppState, key: string) => {
  const entry = s.moods.find((m) => m.date === key)
  return entry && MOODS.find((m) => m.id === entry.mood)
}

const daysAgo = (now: Date, n: number) => {
  const d = parseYmd(ymd(now))
  d.setDate(d.getDate() - n)
  return ymd(d)
}

/** Dia sem registro, já no fim (hoje, a partir das 20h) e ainda dentro do prazo. */
export function canFillMood(s: AppState, key: string, now = new Date()): boolean {
  const today = ymd(now)
  if (moodOf(s, key) || key > today || key < daysAgo(now, MOOD_BACK_DAYS)) return false
  return key < today || now.getHours() >= MOOD_HOUR
}

/**
 * Dias que aparecem como pendentes na Bora, do mais antigo ao mais novo.
 * Dias anteriores só contam depois do primeiro registro: quem nunca usou não começa devendo.
 */
export function pendingMoodDays(s: AppState, now = new Date()): string[] {
  const first = s.moods.reduce((min, m) => (!min || m.date < min ? m.date : min), '')
  const today = ymd(now)
  return Array.from({ length: MOOD_BACK_DAYS + 1 }, (_, i) => daysAgo(now, MOOD_BACK_DAYS - i)).filter(
    (k) => (k === today || (first !== '' && k > first)) && canFillMood(s, k, now),
  )
}

/** "Hoje", "Ontem" ou o dia da semana com a data. */
export function moodDayLabel(key: string, now = new Date()): string {
  if (key === ymd(now)) return 'Hoje'
  if (key === daysAgo(now, 1)) return 'Ontem'
  return capitalize(
    parseYmd(key).toLocaleDateString('pt-BR', { weekday: 'long', day: '2-digit', month: '2-digit' }),
  )
}
