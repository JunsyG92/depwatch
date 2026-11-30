// Daily automatic pull + analysis (pure scheduling logic, testable).

/** Most recent scheduled slot (today or yesterday at `hour`:00 local time) not after `now`. */
export function lastSlot(now: Date, hour: number): Date {
  const slot = new Date(now)
  slot.setHours(hour, 0, 0, 0)
  if (slot > now) slot.setDate(slot.getDate() - 1)
  return slot
}

export function nextSlot(now: Date, hour: number): Date {
  const slot = lastSlot(now, hour)
  slot.setDate(slot.getDate() + 1)
  return slot
}

/**
 * The daily sync is due when the last automatic run happened before the most recent slot.
 * If the computer was off or asleep at the scheduled hour, the sync runs as soon as the app is up.
 */
export function isDailySyncDue(now: Date, hour: number, lastRunIso: string | undefined): boolean {
  if (!lastRunIso) return true
  const last = new Date(lastRunIso)
  if (Number.isNaN(last.getTime())) return true
  return last < lastSlot(now, hour)
}

/** A repository is stale when it was not pulled successfully for more than 24 hours. */
export function isStale(lastPullIso: string | undefined, now: Date = new Date()): boolean {
  if (!lastPullIso) return true
  return now.getTime() - new Date(lastPullIso).getTime() > 24 * 60 * 60 * 1000
}
