import { describe, expect, it } from 'vitest'
import { buildReportData, riskLevel, verdict } from '../src/main/report/data'
import { esc, renderReportHtml } from '../src/main/report/html'
import { countPdfPages } from '../src/main/report/pdf'
import { NOW, fixtureInput } from './report-fixture'

describe('report data', () => {
  const d = buildReportData(fixtureInput())

  it('summarises the client in business terms', () => {
    expect(d.client).toBe('Maison Dubois & Fils')
    expect(d.scopeLabel).toBe('Ensemble du client')
    expect(d.preparedBy).toBe('Équipe technique')
    expect(d.counts).toMatchObject({ apps: 12, analyzed: 11, notAnalyzed: 1 })
    expect(d.counts.vulns).toMatchObject({ critical: 3, high: 4, medium: 3 })
    expect(d.counts.eolApps).toBe(4)
    expect(d.risk).toBe('critical')
    expect(d.verdict).toMatch(/critiques/)
  })

  it('sorts applications from the most urgent and keeps the unanalysed one', () => {
    expect(d.apps[0]?.grade).toBe('critical')
    const idx = (n: string) => d.apps.findIndex((a) => a.name === n)
    expect(idx('dubois/new-project')).toBeGreaterThan(idx('dubois/legacy-crm'))
    expect(idx('dubois/new-project')).toBeLessThan(idx('dubois/hr-reports')) // not analysed: shown before the healthy ones
    const payments = d.apps.find((a) => a.name === 'dubois/payments')!
    expect(payments.issues.join(' ')).toMatch(/2 failles critiques/)
    expect(payments.issues.join(' ')).toMatch(/Node\.js 18 n’est plus mis à jour/)
  })

  it('builds the support calendar and recommended actions', () => {
    const node16 = d.support.find((s) => s.label === 'Node.js' && s.version === '16')!
    expect(node16).toMatchObject({ isEol: true, apps: ['dubois/hr-portal'] })
    expect(d.support[0]?.eolFrom! <= d.support[1]?.eolFrom!).toBe(true)
    expect(d.actions.map((a) => a.priority)).toEqual(expect.arrayContaining(['urgent', 'soon', 'plan']))
    const critical = d.actions.find((a) => a.title.includes('critiques'))!
    expect(critical.apps.sort()).toEqual(['dubois/payments', 'dubois/shop-api'])
    expect(critical.delay).toMatch(/7 jours/)
    expect(d.actions.some((a) => a.title.includes('accès au code') && a.apps.includes('dubois/legacy-crm'))).toBe(true)
  })

  it('groups by project, with the unassigned ones last', () => {
    expect(d.projects.map((p) => p.name)).toEqual(['Application mobile', 'Boutique en ligne', 'Intranet RH', 'Sans projet'])
    expect(d.projects.find((p) => p.name === 'Boutique en ligne')).toMatchObject({ apps: 4, grade: 'critical' })
  })

  it('builds the technical annex only on request, most serious first', () => {
    expect(d.annex?.[0]?.name).toBe('dubois/shop-api')
    expect(d.annex?.[0]?.vulns.map((v) => v.severity)).toEqual(['critical', 'high', 'medium'])
    expect(buildReportData(fixtureInput({ options: { accountId: 'a1', annex: false } })).annex).toBeUndefined()
  })

  it('limits the report to one project', () => {
    const input = fixtureInput()
    const project = input.projects.find((p) => p.id === 'p3')!
    const r = buildReportData({ ...input, project, items: input.items.filter((i) => i.repo.projectId === 'p3') })
    expect(r.scopeLabel).toBe('Projet « Intranet RH »')
    expect(r.counts.apps).toBe(2)
    expect(r.apps.map((a) => a.name).sort()).toEqual(['dubois/hr-portal', 'dubois/hr-reports'])
  })

  it('limits the report to a single application', () => {
    const input = fixtureInput()
    const item = input.items.find((i) => i.repo.name === 'dubois/payments')!
    const r = buildReportData({ ...input, repo: item.repo, items: [item] })
    expect(r.scopeLabel).toBe('Application « dubois/payments »')
    expect(r.counts.apps).toBe(1)
    expect(r.projects).toEqual([])
    expect(r.apps.map((a) => a.name)).toEqual(['dubois/payments'])
    expect(r.annex?.map((a) => a.name)).toEqual(['dubois/payments'])
    const html = renderReportHtml(r)
    expect(html).toContain('de votre application')
    expect(html).not.toContain('Vue par projet')
    const clean = input.items.find((i) => i.repo.name === 'dubois/hr-reports')!
    for (const rt of clean.report!.runtimes) rt.eol = { ...rt.eol!, eolFrom: '2031-01-01', isEol: false }
    expect(buildReportData({ ...input, repo: clean.repo, items: [clean] }).verdict).toMatch(/^Votre application est globalement en bon état/)
  })

  it('maps counts to a risk level', () => {
    const base = { apps: 3, analyzed: 3, grades: { good: 3, warning: 0, critical: 0, unknown: 0 }, vulns: { critical: 0, high: 0, medium: 0, low: 0, unknown: 0 }, possible: 0, eolApps: 0, outdated: 0, major: 0, notAnalyzed: 0 }
    expect(riskLevel(base)).toBe('low')
    expect(riskLevel({ ...base, major: 2 })).toBe('moderate')
    expect(riskLevel({ ...base, eolApps: 1 })).toBe('high')
    expect(riskLevel({ ...base, vulns: { ...base.vulns, critical: 1 } })).toBe('critical')
    expect(riskLevel({ ...base, analyzed: 0 })).toBe('unknown')
    for (const r of ['low', 'moderate', 'high', 'critical', 'unknown'] as const) expect(verdict(r).length).toBeGreaterThan(20)
  })

  it('reports an all-clear client without any action', () => {
    const input = fixtureInput()
    const clean = input.items.filter((i) => ['dubois/hr-reports', 'dubois/status-page'].includes(i.repo.name))
    // Support far from its end: nothing to anticipate.
    for (const i of clean) for (const rt of i.report!.runtimes) rt.eol = { ...rt.eol!, eolFrom: '2031-01-01', isEol: false }
    const r = buildReportData({ ...input, items: clean })
    expect(r.risk).toBe('low')
    expect(r.actions).toEqual([])
    expect(renderReportHtml(r)).toMatch(/Aucune action requise/)
  })
})

describe('report html', () => {
  it('is a self-contained document in French with the key figures', () => {
    const html = renderReportHtml(buildReportData(fixtureInput()))
    expect(html).toMatch(/<html lang="fr">/)
    expect(html).toContain('Maison Dubois &amp; Fils')
    expect(html).toContain('Niveau de risque global')
    expect(html).toContain('Calendrier de fin de support')
    expect(html).toContain('Annexe technique')
    expect(html).toContain('Méthode, sources et glossaire')
    expect(html).not.toMatch(/<script|https?:\/\//i)
  })

  it('escapes everything that comes from repositories or users', () => {
    const input = fixtureInput({ options: { accountId: 'a1', annex: true, preparedBy: '<img src=x onerror=alert(1)>' } })
    input.account.name = '"><script>alert(1)</script>'
    input.items[0]!.repo.name = 'evil/<b>repo</b>'
    const html = renderReportHtml(buildReportData(input))
    expect(html).not.toContain('<script>alert')
    expect(html).not.toContain('<img src=x')
    expect(html).not.toContain('<b>repo</b>')
    expect(html).toContain('&lt;script&gt;alert(1)&lt;/script&gt;')
    expect(esc(`a&b<c>"d"'e'`)).toBe('a&amp;b&lt;c&gt;&quot;d&quot;&#39;e&#39;')
  })

  it('omits the annex when not requested and tells when history is missing', () => {
    const input = fixtureInput({ options: { accountId: 'a1', annex: false } })
    for (const i of input.items) if (i.status) i.status.history = undefined
    const html = renderReportHtml(buildReportData(input))
    expect(html).not.toContain('Annexe technique</h2>')
    expect(html).toMatch(/L’historique se construit/)
  })

  it('formats the generation date in French', () => {
    expect(renderReportHtml(buildReportData(fixtureInput()))).toContain('Analyse du 3 déc. 2026')
    expect(NOW.getFullYear()).toBe(2026)
  })
})

describe('pdf helpers', () => {
  it('counts pages of a PDF buffer', () => {
    const fake = Buffer.from('%PDF-1.4 /Type /Pages ... /Type /Page /X ... /Type/Page ... /Type /Page\n')
    expect(countPdfPages(fake)).toBe(3)
  })
})
