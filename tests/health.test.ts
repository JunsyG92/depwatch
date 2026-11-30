import { describe, expect, it } from 'vitest'
import { computeHealth, headline, summarize, worstGrade } from '../src/shared/health'
import type { Dependency, Vulnerability } from '../src/shared/types'

const base = { dependencies: 10, direct: 10, outdated: 0, majorOutdated: 0, vulnerable: 0, possibleVulns: 0, eolRuntimes: 0, eolFrameworks: 0 }
const none = { critical: 0, high: 0, medium: 0, low: 0, unknown: 0 }

describe('health', () => {
  it('scores a clean repository as good', () => {
    expect(computeHealth({ ...base, vulns: none })).toMatchObject({ score: 100, grade: 'good' })
  })

  it('any critical vulnerability makes the repository critical', () => {
    const h = computeHealth({ ...base, vulns: { ...none, critical: 1 } })
    expect(h.grade).toBe('critical')
    expect(h.reasons[0]).toMatch(/critique/)
  })

  it('penalizes EOL runtimes and major lag', () => {
    expect(computeHealth({ ...base, vulns: none, eolRuntimes: 1 }).score).toBe(80)
    expect(computeHealth({ ...base, vulns: none, majorOutdated: 10 }).score).toBe(80)
    expect(computeHealth({ ...base, vulns: { ...none, high: 1 } }).grade).toBe('warning')
  })

  it('counts vulnerabilities of estimated versions as possible only', () => {
    const vulns: Record<string, Vulnerability> = {
      A: { id: 'A', aliases: [], summary: '', severity: 'critical', url: '', fixed: {} },
      B: { id: 'B', aliases: [], summary: '', severity: 'high', url: '', fixed: {} }
    }
    const d = (name: string, versionSource: Dependency['versionSource'], ids: string[]): Dependency => ({
      name, ecosystem: 'npm', manifest: 'package.json', version: '1.0.0', versionSource, dev: false, direct: true, vulns: ids
    })
    const s = summarize([d('a', 'lockfile', ['A']), d('b', 'range', ['B', 'A'])], vulns, [], [])
    expect(s.vulns).toEqual({ ...none, critical: 1 })
    expect(s.possibleVulns).toBe(1)
  })

  it('orders grades and builds headlines', () => {
    expect(worstGrade(['good', 'warning'])).toBe('warning')
    expect(worstGrade([])).toBe('unknown')
    const h = headline(
      [
        { kind: 'node', declared: '>=18', source: 'package.json', eol: { product: 'nodejs', cycle: '18', isEol: true } },
        { kind: 'node', declared: '18.19.0', source: '.nvmrc', eol: { product: 'nodejs', cycle: '18', isEol: true } }
      ],
      [{ name: 'React', product: 'react', version: '18.2.0', manifest: 'package.json', eol: { product: 'react', cycle: '18', isEol: false } }]
    )
    expect(h).toEqual([
      { label: 'Node.js', version: '18', eol: true, kind: 'runtime' },
      { label: 'React', version: '18', eol: false, kind: 'framework' }
    ])
  })
})
