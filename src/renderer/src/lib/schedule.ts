import type { Schedule } from '@shared/types'

/** Display order of the days (Monday first); values follow Date#getDay (0 = Sunday). */
export const DAYS: Array<{ value: number; short: string; long: string }> = [
  { value: 1, short: 'L', long: 'lundi' },
  { value: 2, short: 'M', long: 'mardi' },
  { value: 3, short: 'M', long: 'mercredi' },
  { value: 4, short: 'J', long: 'jeudi' },
  { value: 5, short: 'V', long: 'vendredi' },
  { value: 6, short: 'S', long: 'samedi' },
  { value: 0, short: 'D', long: 'dimanche' }
]

export const SCHEDULE_PRESETS: Array<{ label: string; schedule: Omit<Schedule, 'runOnLaunch'> }> = [
  { label: 'Tous les jours à 8 h', schedule: { days: [0, 1, 2, 3, 4, 5, 6], times: ['08:00'] } },
  { label: 'Jours ouvrés à 8 h', schedule: { days: [1, 2, 3, 4, 5], times: ['08:00'] } },
  { label: 'Jours ouvrés, 8 h et 14 h', schedule: { days: [1, 2, 3, 4, 5], times: ['08:00', '14:00'] } },
  { label: 'Lundi matin', schedule: { days: [1], times: ['08:00'] } }
]

const WEEKDAYS = [1, 2, 3, 4, 5]

function sameSet(a: number[], b: number[]): boolean {
  return a.length === b.length && a.every((x) => b.includes(x))
}

function joinFr(items: string[]): string {
  return items.length <= 1 ? (items[0] ?? '') : `${items.slice(0, -1).join(', ')} et ${items[items.length - 1]}`
}

/** "Du lundi au vendredi à 08:00 et 14:00". */
export function describeSchedule(s: Schedule): string {
  if (!s.days.length || !s.times.length) return 'Aucune analyse automatique planifiée'
  const when = [...s.times].sort().join(' et ')
  let days: string
  if (s.days.length === 7) days = 'Tous les jours'
  else if (sameSet(s.days, WEEKDAYS)) days = 'Du lundi au vendredi'
  else {
    const names = DAYS.filter((d) => s.days.includes(d.value)).map((d) => d.long)
    days = `Le${names.length > 1 ? 's' : ''} ${joinFr(names)}`
  }
  return `${days} à ${when}${s.runOnLaunch ? ', et au lancement de l’application' : ''}`
}

export function sameSchedule(a: Schedule, b: Omit<Schedule, 'runOnLaunch'>): boolean {
  const at = [...a.times].sort()
  const bt = [...b.times].sort()
  return sameSet(a.days, b.days) && at.length === bt.length && at.every((t, i) => t === bt[i])
}
