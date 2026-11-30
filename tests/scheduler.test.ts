import { describe, expect, it } from 'vitest'
import { isDailySyncDue, isStale, lastSlot, nextSlot } from '../src/main/scheduler'

const at = (s: string) => new Date(s)

describe('scheduler', () => {
  it('computes the last and next daily slots', () => {
    expect(lastSlot(at('2026-03-10T09:30:00'), 8).getTime()).toBe(at('2026-03-10T08:00:00').getTime())
    expect(lastSlot(at('2026-03-10T07:30:00'), 8).getTime()).toBe(at('2026-03-09T08:00:00').getTime())
    expect(nextSlot(at('2026-03-10T09:30:00'), 8).getTime()).toBe(at('2026-03-11T08:00:00').getTime())
  })

  it('runs once per day, catching up after the computer was off', () => {
    expect(isDailySyncDue(at('2026-03-10T09:00:00'), 8, undefined)).toBe(true)
    expect(isDailySyncDue(at('2026-03-10T09:00:00'), 8, at('2026-03-10T08:05:00').toISOString())).toBe(false)
    expect(isDailySyncDue(at('2026-03-10T07:00:00'), 8, at('2026-03-09T08:05:00').toISOString())).toBe(false)
    expect(isDailySyncDue(at('2026-03-10T08:01:00'), 8, at('2026-03-09T08:05:00').toISOString())).toBe(true)
    // App closed for three days: due as soon as it starts.
    expect(isDailySyncDue(at('2026-03-13T15:00:00'), 8, at('2026-03-10T08:05:00').toISOString())).toBe(true)
  })

  it('flags stale pulls', () => {
    const now = at('2026-03-10T12:00:00')
    expect(isStale(undefined, now)).toBe(true)
    expect(isStale(at('2026-03-10T01:00:00').toISOString(), now)).toBe(false)
    expect(isStale(at('2026-03-09T10:00:00').toISOString(), now)).toBe(true)
  })
})
