// Health score of a repository (pure, shared with the UI for explanations).
import type { Dependency, Framework, Headline, Health, ReportSummary, Runtime, RuntimeKind, Severity, Vulnerability } from './types'

const PENALTY: Record<Severity, number> = { critical: 25, high: 12, medium: 4, low: 1, unknown: 2 }

export function summarize(
  deps: Dependency[],
  vulnerabilities: Record<string, Vulnerability>,
  runtimes: Runtime[],
  frameworks: Framework[]
): ReportSummary {
  const direct = deps.filter((d) => d.direct)
  const outdated = direct.filter((d) => d.updateType === 'major' || d.updateType === 'minor' || d.updateType === 'patch')
  const majorOutdated = direct.filter((d) => d.updateType === 'major')
  // A version derived from a range (no lockfile) is an estimate: its vulnerabilities are only "possible".
  const confirmed = new Set(deps.filter((d) => d.versionSource !== 'range').flatMap((d) => d.vulns))
  const possible = new Set(deps.filter((d) => d.versionSource === 'range').flatMap((d) => d.vulns).filter((id) => !confirmed.has(id)))
  const vulns: Record<Severity, number> = { critical: 0, high: 0, medium: 0, low: 0, unknown: 0 }
  for (const id of confirmed) {
    const v = vulnerabilities[id]
    vulns[v?.severity ?? 'unknown']++
  }
  const eolRuntimes = new Set(runtimes.filter((r) => r.eol?.isEol).map((r) => `${r.kind}:${r.eol?.cycle}`)).size
  const eolFrameworks = new Set(frameworks.filter((f) => f.eol?.isEol).map((f) => `${f.product}:${f.eol?.cycle}`)).size
  const summary: Omit<ReportSummary, 'health'> = {
    dependencies: deps.length,
    direct: direct.length,
    outdated: outdated.length,
    majorOutdated: majorOutdated.length,
    vulnerable: deps.filter((d) => d.vulns.length > 0).length,
    vulns,
    possibleVulns: possible.size,
    eolRuntimes,
    eolFrameworks
  }
  return { ...summary, health: computeHealth(summary) }
}

export function computeHealth(s: Omit<ReportSummary, 'health'>): Health {
  const reasons: string[] = []
  let score = 100
  let vulnPenalty = 0
  for (const sev of Object.keys(PENALTY) as Severity[]) vulnPenalty += s.vulns[sev] * PENALTY[sev]
  score -= Math.min(vulnPenalty, 70)
  if (s.vulns.critical) reasons.push(`${s.vulns.critical} faille(s) critique(s)`)
  if (s.vulns.high) reasons.push(`${s.vulns.high} faille(s) élevée(s)`)
  if (s.vulns.medium + s.vulns.low + s.vulns.unknown)
    reasons.push(`${s.vulns.medium + s.vulns.low + s.vulns.unknown} autre(s) faille(s)`)
  if (s.possibleVulns) reasons.push(`${s.possibleVulns} faille(s) possible(s) sur des versions estimées (pas de lockfile)`)
  if (s.eolRuntimes) {
    score -= 20 * s.eolRuntimes
    reasons.push(`${s.eolRuntimes} runtime(s) en fin de vie`)
  }
  if (s.eolFrameworks) {
    score -= 15 * s.eolFrameworks
    reasons.push(`${s.eolFrameworks} framework(s) en fin de vie`)
  }
  if (s.direct > 0) {
    const ratio = s.majorOutdated / s.direct
    const p = Math.round(Math.min(ratio * 40, 20))
    score -= p
    if (s.majorOutdated) reasons.push(`${s.majorOutdated} dépendance(s) en retard d'une version majeure`)
  }
  score = Math.max(0, Math.min(100, Math.round(score)))
  let grade: Health['grade'] = score >= 80 ? 'good' : score >= 50 ? 'warning' : 'critical'
  if (s.vulns.critical > 0) grade = 'critical'
  else if (s.vulns.high > 0 && grade === 'good') grade = 'warning'
  if (s.dependencies === 0 && s.eolRuntimes === 0) {
    reasons.push('aucune dépendance détectée')
  }
  return { score, grade, reasons }
}

export const GRADE_ORDER: Health['grade'][] = ['critical', 'warning', 'unknown', 'good']

export function worstGrade(grades: Health['grade'][]): Health['grade'] {
  for (const g of GRADE_ORDER) if (grades.includes(g)) return g
  return 'unknown'
}

export const RUNTIME_LABEL: Record<RuntimeKind, string> = {
  node: 'Node.js',
  php: 'PHP',
  python: 'Python',
  java: 'Java',
  go: 'Go',
  ruby: 'Ruby',
  dotnet: '.NET',
  rust: 'Rust'
}

/** Compact list of runtimes (one per kind and cycle) and frameworks for list views. */
export function headline(runtimes: Runtime[], frameworks: Framework[]): Headline[] {
  const out: Headline[] = []
  const seen = new Set<string>()
  for (const r of runtimes) {
    const version = r.eol?.cycle ?? r.declared
    const key = `r:${r.kind}:${version}`
    if (seen.has(key)) continue
    seen.add(key)
    out.push({ label: RUNTIME_LABEL[r.kind], version, eol: r.eol?.isEol === true, kind: 'runtime' })
  }
  for (const f of frameworks) {
    const version = f.eol?.cycle ?? f.version
    const key = `f:${f.product}:${version}`
    if (seen.has(key)) continue
    seen.add(key)
    out.push({ label: f.name, version, eol: f.eol?.isEol === true, kind: 'framework' })
  }
  return out
}
