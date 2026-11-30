import type { Dependency, Ecosystem, Severity, Vulnerability } from '@shared/types'

export interface DepFilter {
  query: string
  ecosystem: Ecosystem | 'all'
  only: 'all' | 'outdated' | 'major' | 'vulnerable'
  transitive: boolean
  dev: boolean
}

export const DEFAULT_FILTER: DepFilter = { query: '', ecosystem: 'all', only: 'all', transitive: false, dev: true }

const SEV_RANK: Record<Severity, number> = { critical: 0, high: 1, medium: 2, low: 3, unknown: 4 }
const UPDATE_RANK = { major: 0, minor: 1, patch: 2, unknown: 3, none: 4 } as const

export function depWorstSeverity(d: Dependency, vulns: Record<string, Vulnerability>): Severity | undefined {
  let best: Severity | undefined
  for (const id of d.vulns) {
    const s = vulns[id]?.severity ?? 'unknown'
    if (best === undefined || SEV_RANK[s] < SEV_RANK[best]) best = s
  }
  return best
}

/** Filter, then sort: vulnerable first (by severity), then by update gap, then by name. */
export function filterDeps(deps: Dependency[], vulns: Record<string, Vulnerability>, f: DepFilter): Dependency[] {
  const q = f.query.trim().toLowerCase()
  return deps
    .filter((d) => f.transitive || d.direct)
    .filter((d) => f.dev || !d.dev)
    .filter((d) => f.ecosystem === 'all' || d.ecosystem === f.ecosystem)
    .filter((d) => !q || d.name.toLowerCase().includes(q) || d.manifest.toLowerCase().includes(q))
    .filter((d) => {
      if (f.only === 'vulnerable') return d.vulns.length > 0
      if (f.only === 'major') return d.updateType === 'major'
      if (f.only === 'outdated') return d.updateType === 'major' || d.updateType === 'minor' || d.updateType === 'patch'
      return true
    })
    .sort((a, b) => {
      const sa = depWorstSeverity(a, vulns)
      const sb = depWorstSeverity(b, vulns)
      if (sa !== sb) return (sa ? SEV_RANK[sa] : 9) - (sb ? SEV_RANK[sb] : 9)
      const ua = UPDATE_RANK[a.updateType ?? 'unknown']
      const ub = UPDATE_RANK[b.updateType ?? 'unknown']
      if (ua !== ub) return ua - ub
      return a.name.localeCompare(b.name)
    })
}

export interface VulnRow {
  vuln: Vulnerability
  /** Only affects estimated versions (no lockfile): the vulnerability may not apply. */
  possible: boolean
  packages: Array<{ name: string; ecosystem: Ecosystem; version?: string; direct: boolean; manifest: string; fixed: string[]; estimated: boolean }>
}

/** One row per vulnerability with the affected packages, sorted by severity then score. */
export function vulnRows(deps: Dependency[], vulns: Record<string, Vulnerability>): VulnRow[] {
  const rows = new Map<string, VulnRow>()
  for (const d of deps) {
    for (const id of d.vulns) {
      const v = vulns[id]
      if (!v) continue
      const row = rows.get(id) ?? { vuln: v, possible: true, packages: [] }
      if (d.versionSource !== 'range') row.possible = false
      if (!row.packages.some((p) => p.name === d.name && p.version === d.version))
        row.packages.push({
          name: d.name,
          ecosystem: d.ecosystem,
          version: d.version,
          direct: d.direct,
          manifest: d.manifest,
          fixed: v.fixed[`${d.ecosystem}:${d.name}`] ?? [],
          estimated: d.versionSource === 'range'
        })
      rows.set(id, row)
    }
  }
  return [...rows.values()].sort(
    (a, b) =>
      Number(a.possible) - Number(b.possible) ||
      SEV_RANK[a.vuln.severity] - SEV_RANK[b.vuln.severity] ||
      (b.vuln.score ?? 0) - (a.vuln.score ?? 0)
  )
}
