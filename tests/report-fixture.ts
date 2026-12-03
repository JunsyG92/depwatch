// Synthetic client used by the report tests and the visual preview (no real data).
import { summarize } from '../src/shared/health'
import type { Account, AnalysisReport, Dependency, EolInfo, Project, RepoConfig, RepoStatus, Severity, Vulnerability } from '../src/shared/types'
import type { ReportInput } from '../src/main/report/data'

export const NOW = new Date('2026-12-03T10:00:00')

const account: Account = { id: 'a1', name: 'Maison Dubois & Fils', createdAt: '' }
const projects: Project[] = [
  { id: 'p1', accountId: 'a1', name: 'Boutique en ligne', createdAt: '' },
  { id: 'p2', accountId: 'a1', name: 'Application mobile', createdAt: '' },
  { id: 'p3', accountId: 'a1', name: 'Intranet RH', createdAt: '' }
]

const eol = (product: string, cycle: string, eolFrom: string): EolInfo => ({ product, cycle, eolFrom, isEol: new Date(eolFrom) < NOW })

interface Spec {
  name: string
  project: string | null
  node?: [string, string]
  framework?: [string, string, string, string]
  vulns?: Array<[string, Severity, string]>
  major?: number
  failed?: boolean
  noReport?: boolean
}

const specs: Spec[] = [
  { name: 'dubois/shop-api', project: 'p1', node: ['20', '2026-04-30'], framework: ['Express', 'express', '4', '2029-01-01'], vulns: [['GHSA-aaaa-1111', 'critical', 'jsonwebtoken'], ['GHSA-aaaa-2222', 'high', 'lodash'], ['GHSA-aaaa-3333', 'medium', 'qs']], major: 14 },
  { name: 'dubois/shop-front', project: 'p1', node: ['22', '2027-04-30'], framework: ['Next.js', 'nextjs', '14', '2027-06-01'], vulns: [['GHSA-bbbb-1111', 'high', 'next']], major: 3 },
  { name: 'dubois/shop-admin', project: 'p1', node: ['22', '2027-04-30'], framework: ['React', 'react', '18', '2027-12-01'], major: 1 },
  { name: 'dubois/payments', project: 'p1', node: ['18', '2025-04-30'], vulns: [['GHSA-cccc-1111', 'critical', 'axios'], ['GHSA-cccc-2222', 'critical', 'ws']], major: 22 },
  { name: 'dubois/mobile-api', project: 'p2', node: ['22', '2027-04-30'], framework: ['NestJS', 'nestjs', '10', '2028-01-01'], vulns: [['GHSA-dddd-1111', 'medium', 'multer']], major: 2 },
  { name: 'dubois/mobile-app', project: 'p2', framework: ['React', 'react', '18', '2027-12-01'], major: 0 },
  { name: 'dubois/hr-portal', project: 'p3', node: ['16', '2023-09-11'], framework: ['Laravel', 'laravel', '9', '2024-02-06'], vulns: [['GHSA-eeee-1111', 'high', 'laravel/framework'], ['GHSA-eeee-2222', 'medium', 'guzzle']], major: 9 },
  { name: 'dubois/hr-reports', project: 'p3', node: ['22', '2027-04-30'], major: 0 },
  { name: 'dubois/newsletter', project: null, node: ['22', '2027-04-30'], framework: ['Vue', 'vue', '3', '2027-03-01'], major: 1 },
  { name: 'dubois/legacy-crm', project: null, framework: ['Symfony', 'symfony', '4.4', '2023-11-01'], vulns: [['GHSA-ffff-1111', 'high', 'symfony/http-kernel']], major: 12, failed: true },
  { name: 'dubois/status-page', project: null, node: ['22', '2027-04-30'], major: 0 },
  { name: 'dubois/new-project', project: 'p2', noReport: true }
]

function build(spec: Spec, i: number): { repo: RepoConfig; status: RepoStatus; report?: AnalysisReport } {
  const repo: RepoConfig = {
    id: `r${i}`, accountId: 'a1', projectId: spec.project, url: `https://github.com/${spec.name}.git`, provider: 'github', host: 'github.com', name: spec.name, branch: null, createdAt: ''
  }
  if (spec.noReport) return { repo, status: { repoId: repo.id, lastPullOk: true, lastPullAt: NOW.toISOString() } }
  const vulnerabilities: Record<string, Vulnerability> = {}
  const deps: Dependency[] = []
  for (const [id, severity, pkg] of spec.vulns ?? []) {
    vulnerabilities[id] = { id, aliases: [], cve: `CVE-2026-${1000 + i}${id.length}`, summary: `Faille de type ${severity} dans ${pkg} permettant un accès non autorisé`, severity, score: severity === 'critical' ? 9.8 : severity === 'high' ? 7.5 : 5.3, url: '', fixed: { [`npm:${pkg}`]: ['9.9.9'] } }
    deps.push({ name: pkg, ecosystem: 'npm', manifest: 'package.json', version: '1.2.3', versionSource: 'lockfile', dev: false, direct: true, vulns: [id], latest: '9.9.9', updateType: 'major' })
  }
  for (let k = 0; k < (spec.major ?? 0); k++)
    deps.push({ name: `lib-${i}-${k}`, ecosystem: 'npm', manifest: 'package.json', version: '1.0.0', versionSource: 'lockfile', dev: false, direct: true, vulns: [], latest: '4.0.0', updateType: 'major' })
  for (let k = 0; k < 8; k++)
    deps.push({ name: `ok-${i}-${k}`, ecosystem: 'npm', manifest: 'package.json', version: '2.0.0', versionSource: 'lockfile', dev: false, direct: true, vulns: [], latest: '2.0.0', updateType: 'none' })
  const runtimes: AnalysisReport['runtimes'] = spec.node ? [{ kind: 'node', declared: spec.node[0], source: 'package.json', eol: eol('nodejs', spec.node[0], spec.node[1]) }] : []
  const frameworks: AnalysisReport['frameworks'] = spec.framework ? [{ name: spec.framework[0], product: spec.framework[1], version: `${spec.framework[2]}.0.0`, manifest: 'package.json', eol: eol(spec.framework[1], spec.framework[2], spec.framework[3]) }] : []
  const summary = summarize(deps, vulnerabilities, runtimes, frameworks)
  const report: AnalysisReport = { repoId: repo.id, scannedAt: NOW.toISOString(), manifests: ['package.json'], runtimes, frameworks, dependencies: deps, vulnerabilities, warnings: [], summary }
  // 30 days of history trending down
  const total = Object.values(summary.vulns).reduce((a, b) => a + b, 0)
  const history = Array.from({ length: 20 }, (_, d) => {
    const date = new Date(NOW.getTime() - (19 - d) * 86400e3)
    return { date: `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`, score: Math.max(0, summary.health.score - (19 - d)), vulns: total + Math.round((19 - d) / 4), critical: summary.vulns.critical, outdated: summary.outdated }
  })
  const status: RepoStatus = {
    repoId: repo.id, lastPullAt: new Date(NOW.getTime() - 3600e3).toISOString(), lastPullOk: !spec.failed, lastScanAt: NOW.toISOString(), summary, history,
    headline: []
  }
  return { repo, status, report }
}

export function fixtureInput(over: Partial<ReportInput> = {}): ReportInput {
  return {
    account,
    projects,
    items: specs.map(build),
    options: { accountId: 'a1', annex: true, preparedBy: 'Équipe technique' },
    now: NOW,
    ...over
  }
}
