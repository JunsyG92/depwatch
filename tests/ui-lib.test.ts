import { describe, expect, it } from 'vitest'
import { recordHistory } from '../src/main/service'
import type { AppState, RepoConfig, RepoStatus, ReportSummary } from '../src/shared/types'
import { accountAnalytics, rollup, trend } from '../src/renderer/src/lib/analytics'
import { searchRepos } from '../src/renderer/src/lib/search'

const none = { critical: 0, high: 0, medium: 0, low: 0, unknown: 0 }
const summary = (score: number, v: Partial<typeof none> = {}, extra: Partial<ReportSummary> = {}): ReportSummary => ({
  dependencies: 20, direct: 10, outdated: 2, majorOutdated: 1, vulnerable: 0, vulns: { ...none, ...v }, possibleVulns: 0, eolRuntimes: 0, eolFrameworks: 0,
  health: { score, grade: v.critical ? 'critical' : score >= 80 ? 'good' : 'warning', reasons: [] },
  ...extra
})
const repo = (id: string, name: string, over: Partial<RepoConfig> = {}): RepoConfig => ({
  id, accountId: 'a1', projectId: null, url: `https://github.com/${name}.git`, provider: 'github', host: 'github.com', name, branch: null, createdAt: '', ...over
})
const NOW = new Date('2026-03-10T12:00:00').getTime()
const recent = new Date(NOW - 3600_000).toISOString()

function state(): AppState {
  const status: Record<string, RepoStatus> = {
    r1: { repoId: 'r1', lastPullAt: recent, lastPullOk: true, summary: summary(97), headline: [{ label: 'Laravel', version: '10', eol: false, kind: 'framework' }] },
    r2: { repoId: 'r2', lastPullAt: recent, lastPullOk: true, summary: summary(20, { critical: 2, high: 3 }, { eolRuntimes: 1 }), headline: [{ label: 'Node.js', version: '16', eol: true, kind: 'runtime' }] },
    r3: { repoId: 'r3', lastPullAt: new Date(NOW - 3 * 86400_000).toISOString(), lastPullOk: false },
    r4: { repoId: 'r4', lastPullAt: recent, lastPullOk: true, summary: summary(60, { medium: 4 }) }
  }
  return {
    accounts: [{ id: 'a1', name: 'Café Société', createdAt: '' }],
    projects: [{ id: 'p1', accountId: 'a1', name: 'Boutique', createdAt: '' }],
    repos: [
      repo('r1', 'acme/shop-front', { projectId: 'p1', branch: 'develop' }),
      repo('r2', 'acme/shop-api', { projectId: 'p1' }),
      repo('r3', 'acme/legacy'),
      repo('r4', 'acme/tools')
    ],
    status, settings: {} as AppState['settings'], tokens: [], gitAvailable: true, shortcutRegistered: true, secureStorage: true, platform: 'linux'
  }
}

describe('search', () => {
  it('matches names, accounts, projects, branches and frameworks (accent-insensitive, all words)', () => {
    const s = state()
    expect(searchRepos(s, 'shop').map((h) => h.repo.id).sort()).toEqual(['r1', 'r2'])
    expect(searchRepos(s, 'api')[0]?.repo.id).toBe('r2')
    expect(searchRepos(s, 'cafe societe').length).toBe(4)
    expect(searchRepos(s, 'boutique develop').map((h) => h.repo.id)).toEqual(['r1'])
    expect(searchRepos(s, 'node 16').map((h) => h.repo.id)).toEqual(['r2'])
    expect(searchRepos(s, 'zzz')).toEqual([])
    expect(searchRepos(s, '  ')).toEqual([])
    expect(searchRepos(s, 'sh')[0]?.project).toBe('Boutique')
  })
})

describe('analytics', () => {
  it('rolls up a set of repositories', () => {
    const s = state()
    const r = rollup(s.repos, s.status, NOW)
    expect(r).toMatchObject({ repos: 4, analyzed: 3, failed: 1, stale: 1, attention: 1, avgScore: 59, grade: 'critical', outdated: 6, major: 3, eol: 1 })
    expect(r.vulns).toEqual({ ...none, critical: 2, high: 3, medium: 4 })
    expect(r.grades).toEqual({ good: 1, warning: 1, critical: 1, unknown: 1 })
  })

  it('computes per project, priorities and EOL lists', () => {
    const a = accountAnalytics(state(), 'a1', NOW)
    expect(a.projects.map((p) => p.project?.name ?? null)).toEqual(['Boutique', null])
    expect(a.projects[0]?.rollup).toMatchObject({ repos: 2, avgScore: 59, grade: 'critical' })
    expect(a.projects[1]?.rollup.repos).toBe(2)
    expect(a.priorities.map((p) => p.repo.id)).toEqual(['r2', 'r4'])
    expect(a.eol.map((e) => `${e.repo.id}:${e.label} ${e.version}`)).toEqual(['r2:Node.js 16'])
  })

  it('builds a trend from the history of each repository', () => {
    const s = state()
    s.status.r1!.history = [
      { date: '2026-03-01', score: 90, vulns: 4, critical: 1, outdated: 5 },
      { date: '2026-03-05', score: 95, vulns: 1, critical: 0, outdated: 2 }
    ]
    s.status.r2!.history = [{ date: '2026-03-03', score: 30, vulns: 10, critical: 3, outdated: 8 }]
    expect(trend(s.repos, s.status)).toEqual([
      { date: '2026-03-01', vulns: 4, critical: 1, score: 90 },
      { date: '2026-03-03', vulns: 14, critical: 4, score: 60 },
      { date: '2026-03-05', vulns: 11, critical: 3, score: 63 }
    ])
    expect(trend(s.repos, {})).toEqual([])
  })

  it('records one history point per day', () => {
    const d1 = new Date('2026-03-10T08:00:00')
    let h = recordHistory(undefined, summary(80, { high: 2 }), d1)
    h = recordHistory(h, summary(85, { high: 1 }), new Date('2026-03-10T18:00:00'))
    h = recordHistory(h, summary(90), new Date('2026-03-11T08:00:00'))
    expect(h).toEqual([
      { date: '2026-03-10', score: 85, vulns: 1, critical: 0, outdated: 2 },
      { date: '2026-03-11', score: 90, vulns: 0, critical: 0, outdated: 2 }
    ])
    let long = h
    for (let i = 0; i < 200; i++) long = recordHistory(long, summary(50), new Date(2026, 5, 1 + i))
    expect(long).toHaveLength(120)
  })
})

import { describeSchedule, sameSchedule } from '../src/renderer/src/lib/schedule'

describe('schedule wording', () => {
  it('describes schedules in French', () => {
    const all = [0, 1, 2, 3, 4, 5, 6]
    expect(describeSchedule({ days: all, times: ['08:00'], runOnLaunch: false })).toBe('Tous les jours à 08:00')
    expect(describeSchedule({ days: [1, 2, 3, 4, 5], times: ['14:00', '08:00'], runOnLaunch: true })).toBe('Du lundi au vendredi à 08:00 et 14:00, et au lancement de l’application')
    expect(describeSchedule({ days: [1], times: ['09:30'], runOnLaunch: false })).toBe('Le lundi à 09:30')
    expect(describeSchedule({ days: [1, 4, 0], times: ['07:00'], runOnLaunch: false })).toBe('Les lundi, jeudi et dimanche à 07:00')
    expect(describeSchedule({ days: [], times: ['07:00'], runOnLaunch: false })).toMatch(/Aucune/)
    expect(sameSchedule({ days: [5, 1], times: ['14:00', '08:00'], runOnLaunch: true }, { days: [1, 5], times: ['08:00', '14:00'] })).toBe(true)
  })
})
