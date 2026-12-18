// Data behind the client PDF report, in business wording (pure, testable; no Electron).
import { type TrendPoint, rollup, totalVulns, trend } from '@shared/analytics'
import type {
  Account,
  AnalysisReport,
  HealthGrade,
  Project,
  RepoConfig,
  RepoStatus,
  ReportOptions,
  Severity
} from '@shared/types'
import { RUNTIME_LABEL } from '@shared/health'

export type RiskLevel = 'low' | 'moderate' | 'high' | 'critical' | 'unknown'

export const RISK_LABEL: Record<RiskLevel, string> = {
  low: 'Faible',
  moderate: 'Modéré',
  high: 'Élevé',
  critical: 'Critique',
  unknown: 'Non évalué'
}

export interface ReportInput {
  account: Account
  project?: Project
  /** Report about a single application. */
  repo?: RepoConfig
  projects: Project[]
  items: Array<{ repo: RepoConfig; status?: RepoStatus; report?: AnalysisReport }>
  options: ReportOptions
  now: Date
}

export interface SupportItem {
  label: string
  version: string
  /** End-of-support date (ISO), when announced. */
  eolFrom?: string
  isEol: boolean
  /** Whole months until the end of support (negative once over). */
  monthsLeft?: number
  apps: string[]
}

export interface AppRow {
  name: string
  project?: string
  grade: HealthGrade
  score?: number
  vulns: Record<Severity, number>
  possible: number
  support: Array<{ label: string; version: string; isEol: boolean; eolFrom?: string }>
  issues: string[]
  lastAnalysis?: string
  failed?: string
}

export interface ProjectRow {
  name: string
  apps: number
  grade: HealthGrade
  score?: number
  vulns: Record<Severity, number>
  eolApps: number
}

export interface ActionItem {
  priority: 'urgent' | 'soon' | 'plan'
  title: string
  why: string
  delay: string
  apps: string[]
}

export interface AnnexApp {
  name: string
  vulns: Array<{ id: string; cve?: string; severity: Severity; score?: number; pkg: string; version?: string; fixed?: string; summary: string }>
  moreVulns: number
  outdated: Array<{ name: string; current?: string; latest?: string }>
  moreOutdated: number
}

export interface ReportData {
  client: string
  scopeLabel: string
  generatedAt: string
  preparedBy?: string
  risk: RiskLevel
  verdict: string
  score?: number
  grade: HealthGrade
  counts: {
    apps: number
    analyzed: number
    grades: Record<HealthGrade, number>
    vulns: Record<Severity, number>
    possible: number
    eolApps: number
    outdated: number
    major: number
    notAnalyzed: number
  }
  trend: TrendPoint[]
  projects: ProjectRow[]
  apps: AppRow[]
  support: SupportItem[]
  actions: ActionItem[]
  annex?: AnnexApp[]
}

const MAX_ANNEX_VULNS = 15
const MAX_ANNEX_OUTDATED = 12

export function fmtDate(iso: string | undefined | null): string {
  if (!iso) return '—'
  const d = new Date(iso)
  return Number.isNaN(d.getTime()) ? '—' : d.toLocaleDateString('fr-FR', { day: 'numeric', month: 'short', year: 'numeric' })
}

function monthsBetween(from: Date, to: Date): number {
  return (to.getFullYear() - from.getFullYear()) * 12 + (to.getMonth() - from.getMonth()) - (to.getDate() < from.getDate() ? 1 : 0)
}

export function riskLevel(c: ReportData['counts']): RiskLevel {
  if (c.analyzed === 0) return 'unknown'
  if (c.vulns.critical > 0) return 'critical'
  if (c.vulns.high > 0 || c.eolApps > 0) return 'high'
  if (c.vulns.medium > 0 || c.major > 0 || c.notAnalyzed > 0) return 'moderate'
  return 'low'
}

export function verdict(risk: RiskLevel, single = false): string {
  switch (risk) {
    case 'low':
      return `${single ? 'Votre application est globalement en bon état' : 'Vos applications sont globalement en bon état'}. Aucune faille de sécurité connue ne nécessite d’action urgente.`
    case 'moderate':
      return `${single ? 'Votre application est globalement saine' : 'Vos applications sont globalement saines'}, mais plusieurs points de maintenance méritent d’être planifiés pour éviter qu’ils ne deviennent des risques.`
    case 'high':
      return 'Des risques importants ont été identifiés (failles de sécurité sérieuses et/ou logiciels qui ne sont plus mis à jour par leurs éditeurs). Un plan d’action est recommandé dans les prochaines semaines.'
    case 'critical':
      return 'Des failles de sécurité critiques ont été détectées. Elles peuvent être exploitées par des personnes malveillantes : une correction rapide est fortement recommandée.'
    default:
      return single ? 'L’application n’a pas encore pu être analysée.' : 'Aucune application n’a pu être analysée pour le moment.'
  }
}

const plural = (n: number, one: string, many: string) => `${n} ${n > 1 ? many : one}`

export function buildReportData(input: ReportInput): ReportData {
  const { account, project, repo: singleRepo, items, options, now } = input
  const repos = items.map((i) => i.repo)
  const status: Record<string, RepoStatus> = {}
  for (const i of items) if (i.status) status[i.repo.id] = i.status
  const projectName = (id: string | null) => input.projects.find((p) => p.id === id)?.name

  const r = rollup(repos, status, now.getTime())
  const eolAppIds = new Set(
    items.filter((i) => (i.status?.summary?.eolRuntimes ?? 0) + (i.status?.summary?.eolFrameworks ?? 0) > 0).map((i) => i.repo.id)
  )
  const counts: ReportData['counts'] = {
    apps: r.repos,
    analyzed: r.analyzed,
    grades: r.grades,
    vulns: r.vulns,
    possible: r.possible,
    eolApps: eolAppIds.size,
    outdated: r.outdated,
    major: r.major,
    notAnalyzed: r.repos - r.analyzed
  }
  const risk = riskLevel(counts)

  // ---- applications
  const apps: AppRow[] = items.map(({ repo, status: st, report }) => {
    const s = st?.summary
    const support = dedupeSupport(report)
    const issues: string[] = []
    if (s) {
      if (s.vulns.critical) issues.push(`${plural(s.vulns.critical, 'faille critique', 'failles critiques')} : correction rapide`)
      for (const x of support.filter((x) => x.isEol)) issues.push(`${x.label} ${x.version} n’est plus mis à jour`)
      if (s.majorOutdated) issues.push(`${plural(s.majorOutdated, 'composant très en retard', 'composants très en retard')}`)
    }
    return {
      name: repo.name,
      project: projectName(repo.projectId),
      grade: s?.health.grade ?? 'unknown',
      score: s?.health.score,
      vulns: s?.vulns ?? { critical: 0, high: 0, medium: 0, low: 0, unknown: 0 },
      possible: s?.possibleVulns ?? 0,
      support,
      issues,
      lastAnalysis: st?.lastScanAt,
      failed: st?.lastPullOk === false ? 'Dernière récupération du code en échec' : undefined
    }
  })
  const gradeRank: Record<HealthGrade, number> = { critical: 0, warning: 1, unknown: 2, good: 3 }
  apps.sort((a, b) => gradeRank[a.grade] - gradeRank[b.grade] || (a.score ?? 101) - (b.score ?? 101) || a.name.localeCompare(b.name))

  // ---- projects
  const projects: ProjectRow[] = []
  const projectIds = new Set(items.map((i) => i.repo.projectId))
  for (const p of [...input.projects].sort((a, b) => a.name.localeCompare(b.name))) {
    if (!projectIds.has(p.id)) continue
    const group = items.filter((i) => i.repo.projectId === p.id)
    const gr = rollup(group.map((g) => g.repo), status, now.getTime())
    projects.push({
      name: p.name,
      apps: gr.repos,
      grade: gr.grade,
      score: gr.avgScore,
      vulns: gr.vulns,
      eolApps: group.filter((g) => eolAppIds.has(g.repo.id)).length
    })
  }
  const loose = items.filter((i) => !i.repo.projectId || !input.projects.some((p) => p.id === i.repo.projectId))
  if (loose.length && projects.length) {
    const gr = rollup(loose.map((g) => g.repo), status, now.getTime())
    projects.push({ name: 'Sans projet', apps: gr.repos, grade: gr.grade, score: gr.avgScore, vulns: gr.vulns, eolApps: loose.filter((g) => eolAppIds.has(g.repo.id)).length })
  }

  // ---- support calendar
  const supportMap = new Map<string, SupportItem>()
  for (const { repo, report } of items)
    for (const x of dedupeSupport(report)) {
      const key = `${x.label}|${x.version}`
      const cur = supportMap.get(key) ?? {
        label: x.label,
        version: x.version,
        eolFrom: x.eolFrom,
        isEol: x.isEol,
        monthsLeft: x.eolFrom ? monthsBetween(now, new Date(x.eolFrom)) : undefined,
        apps: []
      }
      if (!cur.apps.includes(repo.name)) cur.apps.push(repo.name)
      supportMap.set(key, cur)
    }
  const support = [...supportMap.values()].sort((a, b) => (a.eolFrom ?? '9999').localeCompare(b.eolFrom ?? '9999') || a.label.localeCompare(b.label))

  // ---- recommended actions
  const actions: ActionItem[] = []
  const names = (pred: (a: AppRow) => boolean) => apps.filter(pred).map((a) => a.name)
  const crit = names((a) => a.vulns.critical > 0)
  if (crit.length)
    actions.push({
      priority: 'urgent',
      title: 'Corriger les failles de sécurité critiques',
      why: 'Ces failles sont connues publiquement et peuvent permettre de voler ou de détruire des données, ou d’interrompre le service. Elles sont activement recherchées par les pirates.',
      delay: 'Délai indicatif : immédiat, sous 7 jours',
      apps: crit
    })
  const high = names((a) => a.vulns.critical === 0 && a.vulns.high > 0)
  if (high.length)
    actions.push({
      priority: 'urgent',
      title: 'Corriger les failles de sécurité élevées',
      why: 'Failles sérieuses qui exposent l’application, même si elles sont un peu plus difficiles à exploiter que les failles critiques.',
      delay: 'Délai indicatif : sous 30 jours',
      apps: high
    })
  const eolNames = names((a) => a.support.some((x) => x.isEol))
  if (eolNames.length)
    actions.push({
      priority: 'soon',
      title: 'Migrer les logiciels qui ne sont plus supportés',
      why: 'Leur éditeur ne publie plus de correctifs de sécurité : toute nouvelle faille restera ouverte. Plus la migration est repoussée, plus elle devient longue et coûteuse.',
      delay: 'Délai indicatif : à planifier sous 3 mois',
      apps: eolNames
    })
  const soonEol = support.filter((x) => !x.isEol && x.monthsLeft !== undefined && x.monthsLeft <= 6)
  if (soonEol.length)
    actions.push({
      priority: 'soon',
      title: 'Anticiper les fins de support proches',
      why: `Ces logiciels cesseront d’être mis à jour dans les 6 prochains mois : ${soonEol.map((x) => `${x.label} ${x.version} (${fmtDate(x.eolFrom)})`).join(', ')}.`,
      delay: 'Délai indicatif : à inscrire au budget des prochains mois',
      apps: [...new Set(soonEol.flatMap((x) => x.apps))]
    })
  const medium = names((a) => a.vulns.critical + a.vulns.high === 0 && a.vulns.medium > 0)
  if (medium.length)
    actions.push({
      priority: 'plan',
      title: 'Traiter les failles de gravité moyenne',
      why: 'Risque limité pris isolément, mais ces failles s’accumulent si elles ne sont jamais traitées.',
      delay: 'Délai indicatif : lors de la prochaine maintenance',
      apps: medium
    })
  const lagging = items.filter(({ status: st }) => st?.summary && st.summary.direct > 0 && st.summary.majorOutdated / st.summary.direct >= 0.3).map((i) => i.repo.name)
  if (lagging.length)
    actions.push({
      priority: 'plan',
      title: 'Planifier une mise à niveau technique',
      why: 'Une part importante des composants utilisés a pris plusieurs versions de retard : la maintenance devient plus lente, plus risquée et plus chère avec le temps.',
      delay: 'Délai indicatif : à intégrer à la feuille de route',
      apps: lagging
    })
  const failed = items.filter(({ status: st }) => st?.lastPullOk === false).map((i) => i.repo.name)
  if (failed.length)
    actions.push({
      priority: 'plan',
      title: 'Rétablir l’accès au code de certaines applications',
      why: 'Le code de ces applications n’a pas pu être récupéré récemment (accès, jeton expiré…). Leur état affiché peut donc être obsolète.',
      delay: 'Délai indicatif : dès que possible, action rapide',
      apps: failed
    })

  // ---- technical annex
  let annex: AnnexApp[] | undefined
  if (options.annex) {
    annex = []
    for (const { repo, report } of items) {
      if (!report) continue
      const rows = new Map<string, AnnexApp['vulns'][number]>()
      for (const d of report.dependencies) {
        if (d.versionSource === 'range') continue
        for (const id of d.vulns) {
          const v = report.vulnerabilities[id]
          if (!v || rows.has(id)) continue
          rows.set(id, {
            id: v.id,
            cve: v.cve,
            severity: v.severity,
            score: v.score,
            pkg: d.name,
            version: d.version,
            fixed: (v.fixed[`${d.ecosystem}:${d.name}`] ?? [])[0],
            summary: v.summary
          })
        }
      }
      const order: Record<Severity, number> = { critical: 0, high: 1, medium: 2, low: 3, unknown: 4 }
      const vulns = [...rows.values()].sort((a, b) => order[a.severity] - order[b.severity] || (b.score ?? 0) - (a.score ?? 0))
      const outdated = report.dependencies.filter((d) => d.direct && d.updateType === 'major')
      if (!vulns.length && !outdated.length) continue
      annex.push({
        name: repo.name,
        vulns: vulns.slice(0, MAX_ANNEX_VULNS),
        moreVulns: Math.max(0, vulns.length - MAX_ANNEX_VULNS),
        outdated: outdated.slice(0, MAX_ANNEX_OUTDATED).map((d) => ({ name: d.name, current: d.version, latest: d.latest })),
        moreOutdated: Math.max(0, outdated.length - MAX_ANNEX_OUTDATED)
      })
    }
    annex.sort((a, b) => b.vulns.length - a.vulns.length || a.name.localeCompare(b.name))
  }

  return {
    client: account.name,
    scopeLabel: singleRepo ? `Application « ${singleRepo.name} »` : project ? `Projet « ${project.name} »` : 'Ensemble du client',
    generatedAt: now.toISOString(),
    preparedBy: options.preparedBy?.trim() || undefined,
    risk,
    verdict: verdict(risk, !!singleRepo),
    score: r.avgScore,
    grade: r.grade,
    counts,
    trend: trend(repos, status),
    // A single application has no project breakdown.
    projects: singleRepo ? [] : projects,
    apps,
    support,
    actions,
    annex
  }
}

/** Runtimes and frameworks of a report, one entry per (label, version). */
function dedupeSupport(report: AnalysisReport | undefined): AppRow['support'] {
  if (!report) return []
  const out: AppRow['support'] = []
  const seen = new Set<string>()
  const push = (label: string, version: string, eol: AnalysisReport['runtimes'][number]['eol']) => {
    const key = `${label}|${version}`
    if (seen.has(key)) return
    seen.add(key)
    out.push({ label, version, isEol: eol?.isEol === true, eolFrom: eol?.eolFrom ?? undefined })
  }
  for (const rt of report.runtimes) push(RUNTIME_LABEL[rt.kind], rt.eol?.cycle ?? rt.declared, rt.eol)
  for (const f of report.frameworks) push(f.name, f.eol?.cycle ?? f.version, f.eol)
  return out
}

export const totalVulnCount = totalVulns
