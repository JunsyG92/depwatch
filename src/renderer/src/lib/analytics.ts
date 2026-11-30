import type { AppState, HealthGrade, HistoryPoint, Project, RepoConfig, Severity } from '@shared/types'

export interface Rollup {
  repos: number
  analyzed: number
  failed: number
  /** No successful pull for more than 26 hours. */
  stale: number
  /** Repositories whose last pull failed or is overdue (each counted once). */
  attention: number
  /** Mean health score of analysed repositories. */
  avgScore?: number
  grade: HealthGrade
  grades: Record<HealthGrade, number>
  vulns: Record<Severity, number>
  possible: number
  deps: number
  direct: number
  outdated: number
  major: number
  eol: number
}

const STALE_MS = 26 * 60 * 60 * 1000

const zeroVulns = (): Record<Severity, number> => ({ critical: 0, high: 0, medium: 0, low: 0, unknown: 0 })

export function rollup(repos: RepoConfig[], status: AppState['status'], now = Date.now()): Rollup {
  const r: Rollup = {
    repos: repos.length,
    analyzed: 0,
    failed: 0,
    stale: 0,
    attention: 0,
    grade: 'unknown',
    grades: { good: 0, warning: 0, critical: 0, unknown: 0 },
    vulns: zeroVulns(),
    possible: 0,
    deps: 0,
    direct: 0,
    outdated: 0,
    major: 0,
    eol: 0
  }
  let scoreSum = 0
  for (const repo of repos) {
    const st = status[repo.id]
    const failed = st?.lastPullOk === false
    const stale = !st?.lastPullAt || now - new Date(st.lastPullAt).getTime() > STALE_MS
    if (failed) r.failed++
    if (stale) r.stale++
    if (failed || stale) r.attention++
    const s = st?.summary
    if (!s) {
      r.grades.unknown++
      continue
    }
    r.analyzed++
    scoreSum += s.health.score
    r.grades[s.health.grade]++
    for (const k of Object.keys(r.vulns) as Severity[]) r.vulns[k] += s.vulns[k]
    r.possible += s.possibleVulns ?? 0
    r.deps += s.dependencies
    r.direct += s.direct
    r.outdated += s.outdated
    r.major += s.majorOutdated
    r.eol += s.eolRuntimes + s.eolFrameworks
  }
  if (r.analyzed) {
    r.avgScore = Math.round(scoreSum / r.analyzed)
    r.grade = r.grades.critical ? 'critical' : r.grades.warning ? 'warning' : 'good'
  }
  return r
}

export const totalVulns = (v: Record<Severity, number>): number => v.critical + v.high + v.medium + v.low + v.unknown

export interface TrendPoint {
  date: string
  vulns: number
  critical: number
  score: number
}

/**
 * Evolution for a set of repositories: for each day with at least one analysis, the sum of
 * vulnerabilities and the mean score using each repository's latest known point at that day.
 */
export function trend(repos: RepoConfig[], status: AppState['status'], days = 30): TrendPoint[] {
  const series = repos.map((r) => status[r.id]?.history ?? []).filter((h) => h.length)
  const dates = [...new Set(series.flatMap((h) => h.map((p) => p.date)))].sort().slice(-days)
  return dates.map((date) => {
    let vulns = 0
    let critical = 0
    let score = 0
    let n = 0
    for (const h of series) {
      let last: HistoryPoint | undefined
      for (const p of h) if (p.date <= date) last = p
      if (!last) continue
      vulns += last.vulns
      critical += last.critical
      score += last.score
      n++
    }
    return { date, vulns, critical, score: n ? Math.round(score / n) : 0 }
  })
}

export interface Analytics {
  overall: Rollup
  projects: Array<{ project: Project | null; rollup: Rollup; trend: TrendPoint[] }>
  /** Repositories to handle first: critical grade or lowest score. */
  priorities: Array<{ repo: RepoConfig; score: number; grade: HealthGrade; critical: number; high: number }>
  eol: Array<{ repo: RepoConfig; label: string; version: string }>
  trend: TrendPoint[]
}

export function accountAnalytics(state: AppState, accountId: string, now = Date.now()): Analytics {
  const repos = state.repos.filter((r) => r.accountId === accountId)
  const projects = state.projects.filter((p) => p.accountId === accountId).sort((a, b) => a.name.localeCompare(b.name))
  const groups: Array<{ project: Project | null; repos: RepoConfig[] }> = projects.map((project) => ({
    project,
    repos: repos.filter((r) => r.projectId === project.id)
  }))
  const loose = repos.filter((r) => !projects.some((p) => p.id === r.projectId))
  if (loose.length) groups.push({ project: null, repos: loose })

  const priorities = repos
    .flatMap((repo) => {
      const s = state.status[repo.id]?.summary
      return s ? [{ repo, score: s.health.score, grade: s.health.grade, critical: s.vulns.critical, high: s.vulns.high }] : []
    })
    .filter((x) => x.grade !== 'good' || x.critical + x.high > 0)
    .sort((a, b) => b.critical - a.critical || a.score - b.score || b.high - a.high)
    .slice(0, 6)

  const eol = repos.flatMap((repo) =>
    (state.status[repo.id]?.headline ?? []).filter((h) => h.eol).map((h) => ({ repo, label: h.label, version: h.version }))
  )

  return {
    overall: rollup(repos, state.status, now),
    projects: groups.map((g) => ({ project: g.project, rollup: rollup(g.repos, state.status, now), trend: trend(g.repos, state.status) })),
    priorities,
    eol,
    trend: trend(repos, state.status)
  }
}
