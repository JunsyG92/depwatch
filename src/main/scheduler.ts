// Automatic pull + analysis calendar (pure, testable).
import type { Schedule } from '@shared/types'

export const LAUNCH_MIN_AGE_MS = 4 * 60 * 60 * 1000

export const TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$/

/** Slots (Dates) of the schedule in the 9 days around `now`. */
function slots(now: Date, s: Schedule): Date[] {
  const out: Date[] = []
  for (let offset = -8; offset <= 8; offset++) {
    const day = new Date(now.getFullYear(), now.getMonth(), now.getDate() + offset)
    if (!s.days.includes(day.getDay())) continue
    for (const t of s.times) {
      if (!TIME_RE.test(t)) continue
      const [h, m] = t.split(':').map(Number)
      out.push(new Date(day.getFullYear(), day.getMonth(), day.getDate(), h, m, 0, 0))
    }
  }
  return out.sort((a, b) => a.getTime() - b.getTime())
}

/** Most recent scheduled moment not after `now`, or undefined when the schedule is empty. */
export function lastSlot(now: Date, s: Schedule): Date | undefined {
  return slots(now, s).filter((d) => d.getTime() <= now.getTime()).pop()
}

export function nextSlot(now: Date, s: Schedule): Date | undefined {
  return slots(now, s).find((d) => d.getTime() > now.getTime())
}

/**
 * Due when the last automatic run happened before the most recent slot. A computer that was off or asleep at the
 * scheduled time therefore catches up as soon as the app is running again (once, not once per missed slot).
 */
export function isSyncDue(now: Date, s: Schedule, lastRunIso: string | undefined): boolean {
  const slot = lastSlot(now, s)
  if (!slot) return false
  if (!lastRunIso) return true
  const last = new Date(lastRunIso)
  return Number.isNaN(last.getTime()) || last < slot
}

/** "Run when the app starts" option: only when the last run is old enough not to repeat needlessly. */
export function isLaunchSyncDue(now: Date, s: Schedule, lastRunIso: string | undefined): boolean {
  if (!s.runOnLaunch) return false
  if (!lastRunIso) return true
  const last = new Date(lastRunIso).getTime()
  return Number.isNaN(last) || now.getTime() - last > LAUNCH_MIN_AGE_MS
}

/** A repository is stale when it was not pulled successfully for more than 24 hours. */
export function isStale(lastPullIso: string | undefined, now: Date = new Date()): boolean {
  if (!lastPullIso) return true
  return now.getTime() - new Date(lastPullIso).getTime() > 24 * 60 * 60 * 1000
}

/** Validated copy of a schedule coming from the UI. */
export function cleanSchedule(input: Partial<Schedule> | undefined, fallback: Schedule): Schedule {
  if (!input) return fallback
  const days = Array.isArray(input.days) ? [...new Set(input.days.map(Number).filter((d) => Number.isInteger(d) && d >= 0 && d <= 6))].sort() : fallback.days
  const times = Array.isArray(input.times) ? [...new Set(input.times.filter((t): t is string => typeof t === 'string' && TIME_RE.test(t)))].sort().slice(0, 6) : fallback.times
  return { days, times, runOnLaunch: typeof input.runOnLaunch === 'boolean' ? input.runOnLaunch : fallback.runOnLaunch }
}
