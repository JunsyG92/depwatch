import { describe, expect, it } from 'vitest'
import type { Schedule } from '../src/shared/types'
import { cleanSchedule, isLaunchSyncDue, isStale, isSyncDue, lastSlot, nextSlot } from '../src/main/scheduler'

const at = (s: string) => new Date(s)
const DAILY8: Schedule = { days: [0, 1, 2, 3, 4, 5, 6], times: ['08:00'], runOnLaunch: false }
// 2026-03-09 is a Monday.
const WEEKDAYS: Schedule = { days: [1, 2, 3, 4, 5], times: ['08:00', '14:00'], runOnLaunch: false }

describe('scheduler', () => {
  it('finds the last and next slots of a daily schedule', () => {
    expect(lastSlot(at('2026-03-10T09:30:00'), DAILY8)).toEqual(at('2026-03-10T08:00:00'))
    expect(lastSlot(at('2026-03-10T07:30:00'), DAILY8)).toEqual(at('2026-03-09T08:00:00'))
    expect(nextSlot(at('2026-03-10T09:30:00'), DAILY8)).toEqual(at('2026-03-11T08:00:00'))
  })

  it('handles several times a day and skipped days', () => {
    // Friday 15:00 -> next is Monday 08:00; Monday 10:00 -> next is 14:00.
    expect(nextSlot(at('2026-03-13T15:00:00'), WEEKDAYS)).toEqual(at('2026-03-16T08:00:00'))
    expect(nextSlot(at('2026-03-09T10:00:00'), WEEKDAYS)).toEqual(at('2026-03-09T14:00:00'))
    expect(lastSlot(at('2026-03-15T12:00:00'), WEEKDAYS)).toEqual(at('2026-03-13T14:00:00'))
    const monday: Schedule = { days: [1], times: ['09:30'], runOnLaunch: false }
    expect(nextSlot(at('2026-03-10T09:00:00'), monday)).toEqual(at('2026-03-16T09:30:00'))
  })

  it('has no slot for an empty schedule', () => {
    const none: Schedule = { days: [], times: ['08:00'], runOnLaunch: false }
    expect(lastSlot(at('2026-03-10T09:00:00'), none)).toBeUndefined()
    expect(nextSlot(at('2026-03-10T09:00:00'), none)).toBeUndefined()
    expect(isSyncDue(at('2026-03-10T09:00:00'), none, undefined)).toBe(false)
  })

  it('runs once per slot, catching up after the computer was off', () => {
    expect(isSyncDue(at('2026-03-10T09:00:00'), DAILY8, undefined)).toBe(true)
    expect(isSyncDue(at('2026-03-10T09:00:00'), DAILY8, at('2026-03-10T08:05:00').toISOString())).toBe(false)
    expect(isSyncDue(at('2026-03-10T07:00:00'), DAILY8, at('2026-03-09T08:05:00').toISOString())).toBe(false)
    expect(isSyncDue(at('2026-03-10T08:01:00'), DAILY8, at('2026-03-09T08:05:00').toISOString())).toBe(true)
    // Closed for three days: a single catch-up run.
    expect(isSyncDue(at('2026-03-13T15:00:00'), DAILY8, at('2026-03-10T08:05:00').toISOString())).toBe(true)
    // Weekend: the Friday 14:00 run is still the latest slot on Sunday.
    expect(isSyncDue(at('2026-03-15T12:00:00'), WEEKDAYS, at('2026-03-13T14:02:00').toISOString())).toBe(false)
    expect(isSyncDue(at('2026-03-14T12:00:00'), WEEKDAYS, at('2026-03-13T09:00:00').toISOString())).toBe(true)
  })

  it('runs at launch only when enabled and the last run is old', () => {
    const s = { ...DAILY8, runOnLaunch: true }
    const now = at('2026-03-10T12:00:00')
    expect(isLaunchSyncDue(now, DAILY8, undefined)).toBe(false)
    expect(isLaunchSyncDue(now, s, undefined)).toBe(true)
    expect(isLaunchSyncDue(now, s, at('2026-03-10T10:00:00').toISOString())).toBe(false)
    expect(isLaunchSyncDue(now, s, at('2026-03-10T07:00:00').toISOString())).toBe(true)
  })

  it('validates a schedule coming from the UI', () => {
    expect(cleanSchedule({ days: [5, 1, 1, 9, -1, 2.5], times: ['14:00', '08:00', '25:00', 'abc', '08:00'], runOnLaunch: true }, DAILY8)).toEqual({
      days: [1, 5],
      times: ['08:00', '14:00'],
      runOnLaunch: true
    })
    expect(cleanSchedule(undefined, DAILY8)).toBe(DAILY8)
    expect(cleanSchedule({ times: Array.from({ length: 12 }, (_, i) => `${String(i).padStart(2, '0')}:00`) }, DAILY8).times).toHaveLength(6)
  })

  it('flags stale pulls', () => {
    const now = at('2026-03-10T12:00:00')
    expect(isStale(undefined, now)).toBe(true)
    expect(isStale(at('2026-03-10T01:00:00').toISOString(), now)).toBe(false)
    expect(isStale(at('2026-03-09T10:00:00').toISOString(), now)).toBe(true)
  })
})
