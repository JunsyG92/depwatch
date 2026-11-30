import { describe, expect, it } from 'vitest'
import { cvss3Score, severityFromLabel, severityFromScore } from '../src/main/core/cvss'

describe('cvss', () => {
  it('computes CVSS 3.x base scores', () => {
    expect(cvss3Score('CVSS:3.1/AV:N/AC:L/PR:N/UI:N/S:U/C:H/I:H/A:H')).toBe(9.8)
    expect(cvss3Score('CVSS:3.1/AV:N/AC:L/PR:N/UI:N/S:C/C:H/I:H/A:H')).toBe(10)
    expect(cvss3Score('CVSS:3.1/AV:N/AC:L/PR:H/UI:N/S:U/C:H/I:H/A:H')).toBe(7.2)
    expect(cvss3Score('CVSS:3.0/AV:N/AC:H/PR:N/UI:R/S:U/C:L/I:N/A:N')).toBe(3.1)
    expect(cvss3Score('CVSS:3.1/AV:N/AC:L/PR:N/UI:N/S:U/C:N/I:N/A:N')).toBe(0)
    expect(cvss3Score('CVSS:4.0/AV:N/AC:L/AT:N/PR:N/UI:N/VC:H/VI:H/VA:H/SC:N/SI:N/SA:N')).toBeUndefined()
  })

  it('maps scores and labels to severities', () => {
    expect(severityFromScore(9.8)).toBe('critical')
    expect(severityFromScore(7.0)).toBe('high')
    expect(severityFromScore(5.3)).toBe('medium')
    expect(severityFromScore(2.0)).toBe('low')
    expect(severityFromLabel('MODERATE')).toBe('medium')
    expect(severityFromLabel('nope')).toBeUndefined()
  })
})
