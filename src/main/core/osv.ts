// Vulnerability lookup against OSV.dev (aggregates GitHub Advisories, NVD CVEs, PyPA, RustSec, Go...).
import type { Dependency, Ecosystem, Severity, Vulnerability } from '@shared/types'
import { cvss3Score, severityFromLabel, severityFromScore } from './cvss'
import { type CacheStore, type Http, mapLimit } from './http'

const OSV = 'https://api.osv.dev/v1'
const BATCH = 500
const DETAIL_TTL = 7 * 24 * 60 * 60 * 1000

interface OsvVuln {
  id: string
  summary?: string
  details?: string
  aliases?: string[]
  published?: string
  modified?: string
  severity?: Array<{ type: string; score: string }>
  database_specific?: { severity?: string }
  affected?: Array<{
    package?: { name: string; ecosystem: string }
    ranges?: Array<{ type: string; events: Array<{ introduced?: string; fixed?: string; last_affected?: string; limit?: string }> }>
    ecosystem_specific?: { severity?: string }
    database_specific?: { severity?: string }
  }>
}

/** Version format expected by OSV for each ecosystem. */
export function osvVersion(ecosystem: Ecosystem, version: string): string {
  if (ecosystem === 'Go') return version.startsWith('v') ? version : `v${version}`
  return version.replace(/^v(?=\d)/, '')
}

export function toVulnerability(v: OsvVuln): Vulnerability {
  let score: number | undefined
  for (const s of v.severity ?? []) {
    if (s.type === 'CVSS_V3') score = cvss3Score(s.score)
    if (score !== undefined) break
  }
  let severity: Severity | undefined = severityFromLabel(v.database_specific?.severity)
  if (!severity) {
    for (const a of v.affected ?? []) {
      severity = severityFromLabel(a.ecosystem_specific?.severity ?? a.database_specific?.severity)
      if (severity) break
    }
  }
  if (!severity && score !== undefined) severity = severityFromScore(score)
  const fixed: Record<string, string[]> = {}
  for (const a of v.affected ?? []) {
    if (!a.package) continue
    const key = `${a.package.ecosystem}:${a.package.name}`
    for (const r of a.ranges ?? [])
      for (const e of r.events)
        if (e.fixed) {
          const list = (fixed[key] ??= [])
          const f = e.fixed.replace(/^v(?=\d)/, '')
          if (!list.includes(f)) list.push(f)
        }
  }
  const aliases = v.aliases ?? []
  const cve = [v.id, ...aliases].find((a) => a.startsWith('CVE-'))
  return {
    id: v.id,
    aliases,
    cve,
    summary: v.summary ?? (v.details ?? '').split('\n')[0]!.slice(0, 240),
    severity: severity ?? 'unknown',
    score,
    published: v.published,
    modified: v.modified,
    url: `https://osv.dev/vulnerability/${encodeURIComponent(v.id)}`,
    fixed
  }
}

export interface VulnScanResult {
  vulnerabilities: Record<string, Vulnerability>
  warnings: string[]
}

/**
 * Query OSV for every dependency with a concrete version and attach vulnerability ids to it (mutates `deps`).
 * Several advisories describing the same CVE (GHSA + CVE + PYSEC) are merged through aliases.
 */
export async function scanVulnerabilities(http: Http, cache: CacheStore, deps: Dependency[]): Promise<VulnScanResult> {
  const warnings: string[] = []
  const keyOf = (d: Dependency) => `${d.ecosystem}|${d.name}|${d.version}`
  const unique = new Map<string, Dependency>()
  for (const d of deps) if (d.version) unique.set(keyOf(d), d)
  const queries = [...unique.values()]
  const idsByKey = new Map<string, Array<{ id: string; modified?: string }>>()
  for (let i = 0; i < queries.length; i += BATCH) {
    const chunk = queries.slice(i, i + BATCH)
    try {
      const res = await http.json<{ results: Array<{ vulns?: Array<{ id: string; modified?: string }> }> }>(
        `${OSV}/querybatch`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            queries: chunk.map((d) => ({
              package: { name: d.name, ecosystem: d.ecosystem },
              version: osvVersion(d.ecosystem, d.version!)
            }))
          })
        }
      )
      res.results.forEach((r, j) => {
        if (r.vulns?.length) idsByKey.set(keyOf(chunk[j]!), r.vulns)
      })
    } catch (e) {
      warnings.push(`OSV injoignable : ${e instanceof Error ? e.message : String(e)}`)
      return { vulnerabilities: {}, warnings }
    }
  }
  const allIds = new Map<string, string | undefined>()
  for (const list of idsByKey.values()) for (const v of list) allIds.set(v.id, v.modified)
  const details = new Map<string, Vulnerability>()
  await mapLimit([...allIds], 8, async ([id, modified]) => {
    const key = `osv:${id}`
    const cached = cache.get<Vulnerability>(key, DETAIL_TTL)
    if (cached && (!modified || cached.modified === modified)) {
      details.set(id, cached)
      return
    }
    try {
      const v = toVulnerability(await http.json<OsvVuln>(`${OSV}/vulns/${encodeURIComponent(id)}`))
      cache.set(key, v)
      details.set(id, v)
    } catch (e) {
      warnings.push(`OSV ${id} : ${e instanceof Error ? e.message : String(e)}`)
      details.set(id, {
        id,
        aliases: [],
        summary: '',
        severity: 'unknown',
        url: `https://osv.dev/vulnerability/${id}`,
        fixed: {}
      })
    }
  })
  // Merge duplicates: keep one advisory per alias group (prefer GHSA, which has the best metadata).
  const canonical = new Map<string, string>()
  const vulnerabilities: Record<string, Vulnerability> = {}
  const rank = (id: string) => (id.startsWith('GHSA-') ? 0 : id.startsWith('CVE-') ? 2 : 1)
  for (const v of [...details.values()].sort((a, b) => rank(a.id) - rank(b.id))) {
    const existing = [v.id, ...v.aliases].map((a) => canonical.get(a)).find(Boolean)
    if (existing) {
      canonical.set(v.id, existing)
      const target = vulnerabilities[existing]!
      if (!target.cve && v.cve) target.cve = v.cve
      if (target.severity === 'unknown') target.severity = v.severity
      target.score ??= v.score
      for (const [k, list] of Object.entries(v.fixed)) target.fixed[k] = [...new Set([...(target.fixed[k] ?? []), ...list])]
      continue
    }
    vulnerabilities[v.id] = v
    for (const a of [v.id, ...v.aliases]) canonical.set(a, v.id)
  }
  for (const d of deps) {
    if (!d.version) continue
    const ids = idsByKey.get(keyOf(d)) ?? []
    d.vulns = [...new Set(ids.map((x) => canonical.get(x.id) ?? x.id))]
  }
  return { vulnerabilities, warnings }
}

const SEVERITY_ORDER: Severity[] = ['critical', 'high', 'medium', 'low', 'unknown']

export function worstSeverity(list: Severity[]): Severity | undefined {
  for (const s of SEVERITY_ORDER) if (list.includes(s)) return s
  return undefined
}
