// Self-contained HTML of the client report (inline CSS + inline SVG charts, no scripts, no external resources).
// It is turned into a PDF by Chromium (printToPDF). Every dynamic string goes through esc().
import type { HealthGrade, Severity } from '@shared/types'
import { type AnnexApp, type ReportData, RISK_LABEL, type RiskLevel, type SupportItem, fmtDate } from './data'

export const esc = (v: unknown): string =>
  String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!)

const C = {
  good: '#2f9e63',
  warning: '#e0a030',
  orange: '#e8743b',
  critical: '#d64545',
  unknown: '#9aa0a6',
  ink: '#1f2430',
  muted: '#6b7280',
  line: '#e5e7eb',
  soft: '#f6f3ee',
  accent: '#d97757'
}

const GRADE_COLOR: Record<HealthGrade, string> = { good: C.good, warning: C.warning, critical: C.critical, unknown: C.unknown }
const GRADE_LABEL: Record<HealthGrade, string> = { good: 'Bon état', warning: 'À surveiller', critical: 'Critique', unknown: 'Non analysé' }
const RISK_COLOR: Record<RiskLevel, string> = { low: C.good, moderate: C.warning, high: C.orange, critical: C.critical, unknown: C.unknown }
const SEV_COLOR: Record<Severity, string> = { critical: C.critical, high: C.orange, medium: C.warning, low: '#5b7fa6', unknown: C.unknown }
const SEV_LABEL: Record<Severity, string> = { critical: 'Critique', high: 'Élevée', medium: 'Moyenne', low: 'Faible', unknown: 'Non classée' }
const SEV_ACTION: Record<Severity, string> = {
  critical: 'à corriger tout de suite',
  high: 'à corriger sous 30 jours',
  medium: 'à planifier',
  low: 'à surveiller',
  unknown: 'à qualifier'
}
const SEVS: Severity[] = ['critical', 'high', 'medium', 'low', 'unknown']

const plural = (n: number, one: string, many: string) => `${n} ${n > 1 ? many : one}`

// ---------------------------------------------------------------- charts

function donut(parts: Array<{ value: number; color: string }>, center: string, sub: string, size = 150): string {
  const r = 54
  const circ = 2 * Math.PI * r
  const total = parts.reduce((n, p) => n + p.value, 0)
  let offset = 0
  const arcs = total
    ? parts
        .filter((p) => p.value > 0)
        .map((p) => {
          const len = (p.value / total) * circ
          const el = `<circle cx="70" cy="70" r="${r}" fill="none" stroke="${p.color}" stroke-width="18" stroke-dasharray="${len.toFixed(2)} ${(circ - len).toFixed(2)}" stroke-dashoffset="${(-offset).toFixed(2)}" transform="rotate(-90 70 70)"/>`
          offset += len
          return el
        })
        .join('')
    : ''
  return `<svg width="${size}" height="${size}" viewBox="0 0 140 140" role="img" aria-label="${esc(sub)}">
    <circle cx="70" cy="70" r="${r}" fill="none" stroke="${C.line}" stroke-width="18"/>${arcs}
    <text x="70" y="70" text-anchor="middle" font-size="30" font-weight="700" fill="${C.ink}">${esc(center)}</text>
    <text x="70" y="90" text-anchor="middle" font-size="10" fill="${C.muted}">${esc(sub)}</text>
  </svg>`
}

function stackBar(parts: Array<{ value: number; color: string }>): string {
  const total = parts.reduce((n, p) => n + p.value, 0)
  if (!total) return `<div class="stack"><span style="flex:1;background:${C.line}"></span></div>`
  return `<div class="stack">${parts
    .filter((p) => p.value > 0)
    .map((p) => `<span style="flex:${p.value};background:${p.color}"></span>`)
    .join('')}</div>`
}

function trendChart(points: ReportData['trend']): string {
  if (points.length < 2)
    return `<p class="muted small">L’historique se construit au fil des analyses (une mesure par jour). Il apparaîtra ici dès que plusieurs jours de données seront disponibles.</p>`
  const w = 560
  const h = 150
  const padL = 34
  const padB = 22
  const vals = points.map((p) => p.vulns)
  const max = Math.max(...vals, 1)
  const x = (i: number) => padL + (i / (points.length - 1)) * (w - padL - 10)
  const y = (v: number) => 10 + (1 - v / max) * (h - 10 - padB)
  const line = vals.map((v, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)} ${y(v).toFixed(1)}`).join(' ')
  const area = `${line} L${x(vals.length - 1).toFixed(1)} ${y(0).toFixed(1)} L${x(0).toFixed(1)} ${y(0).toFixed(1)} Z`
  const first = vals[0]!
  const last = vals[vals.length - 1]!
  const better = last < first
  const color = last === first ? C.muted : better ? C.good : C.critical
  return `<svg width="100%" viewBox="0 0 ${w} ${h}" role="img" aria-label="Évolution du nombre de failles">
    <line x1="${padL}" y1="${y(0)}" x2="${w - 10}" y2="${y(0)}" stroke="${C.line}"/>
    <line x1="${padL}" y1="${y(max)}" x2="${w - 10}" y2="${y(max)}" stroke="${C.line}" stroke-dasharray="3 3"/>
    <text x="${padL - 6}" y="${y(max) + 3}" text-anchor="end" font-size="9" fill="${C.muted}">${max}</text>
    <text x="${padL - 6}" y="${y(0) + 3}" text-anchor="end" font-size="9" fill="${C.muted}">0</text>
    <path d="${area}" fill="${color}" opacity="0.12"/>
    <path d="${line}" fill="none" stroke="${color}" stroke-width="2.5" stroke-linejoin="round" stroke-linecap="round"/>
    <circle cx="${x(vals.length - 1)}" cy="${y(last)}" r="4" fill="${color}"/>
    <text x="${padL}" y="${h - 6}" font-size="9" fill="${C.muted}">${esc(fmtDate(points[0]!.date))}</text>
    <text x="${w - 10}" y="${h - 6}" text-anchor="end" font-size="9" fill="${C.muted}">${esc(fmtDate(points[points.length - 1]!.date))}</text>
  </svg>
  <p class="small ${last < first ? 'good-t' : last > first ? 'bad-t' : 'muted'}">${
    last === first
      ? `Nombre de failles stable (${last}).`
      : `${last < first ? 'Amélioration' : 'Dégradation'} : de ${first} à ${last} failles confirmées sur la période.`
  }</p>`
}

// ---------------------------------------------------------------- small blocks

const pill = (color: string, text: string) => `<span class="pill" style="background:${color}1f;color:${color};border-color:${color}55">${esc(text)}</span>`
const gradePill = (g: HealthGrade, score?: number) => pill(GRADE_COLOR[g], `${GRADE_LABEL[g]}${score !== undefined && g !== 'unknown' ? ` · ${score}` : ''}`)

function vulnChips(v: Record<Severity, number>): string {
  const shown = SEVS.filter((s) => v[s] > 0)
  if (!shown.length) return `<span class="good-t small">Aucune</span>`
  return shown.map((s) => `<span class="chip" style="background:${SEV_COLOR[s]}1f;color:${SEV_COLOR[s]}">${v[s]} ${esc(SEV_LABEL[s].toLowerCase())}${v[s] > 1 && s !== 'unknown' && s !== 'low' ? 's' : ''}</span>`).join(' ')
}

function kpi(value: string, label: string, color = C.ink, note = ''): string {
  return `<div class="kpi"><div class="kpi__v" style="color:${color}">${value}</div><div class="kpi__l">${esc(label)}</div>${note ? `<div class="kpi__n">${esc(note)}</div>` : ''}</div>`
}

function impactBoxes(d: ReportData): string {
  const c = d.counts
  const sec = c.vulns.critical > 0 ? 'critical' : c.vulns.high > 0 ? 'high' : c.vulns.medium > 0 ? 'moderate' : 'low'
  const cont = c.eolApps > 0 || d.apps.some((a) => a.failed) ? (c.eolApps > 0 ? 'high' : 'moderate') : 'low'
  const comp = c.vulns.critical + c.vulns.high > 0 ? 'high' : c.vulns.medium > 0 ? 'moderate' : 'low'
  const cost = c.major === 0 ? 'low' : c.major >= Math.max(5, c.apps * 3) ? 'high' : 'moderate'
  const box = (title: string, risk: RiskLevel, text: string) =>
    `<div class="impact" style="border-left-color:${RISK_COLOR[risk]}"><div class="impact__h"><b>${esc(title)}</b>${pill(RISK_COLOR[risk], RISK_LABEL[risk])}</div><p>${esc(text)}</p></div>`
  return `<div class="impacts">
    ${box('Sécurité des données', sec, c.vulns.critical + c.vulns.high > 0 ? `${plural(c.vulns.critical + c.vulns.high, 'faille grave est connue', 'failles graves sont connues')} dans vos applications. Non corrigées, elles peuvent permettre un accès non autorisé aux données de vos clients ou de votre entreprise.` : 'Aucune faille grave connue n’a été détectée. Les données sont correctement protégées vis-à-vis des failles publiées à ce jour.')}
    ${box('Continuité de service', cont, c.eolApps > 0 ? `${plural(c.eolApps, 'application utilise', 'applications utilisent')} des logiciels qui ne sont plus maintenus par leur éditeur : en cas de panne ou d’attaque, il n’y aura plus de correctif officiel.` : 'Les logiciels utilisés sont encore maintenus par leurs éditeurs : les correctifs de sécurité continueront d’être publiés.')}
    ${box('Conformité et réputation', comp, c.vulns.critical + c.vulns.high > 0 ? 'Une fuite de données due à une faille connue et non corrigée peut engager la responsabilité de l’entreprise (RGPD, obligations contractuelles) et ternir son image.' : 'Le niveau d’exposition actuel est compatible avec les bonnes pratiques de sécurité attendues par les clients et les autorités.')}
    ${box('Coûts et agilité', cost, c.major > 0 ? `${plural(c.major, 'composant a pris', 'composants ont pris')} plusieurs versions de retard. Plus ce retard s’accumule, plus les mises à jour futures coûtent cher et prennent du temps.` : 'Les composants techniques sont à jour : les évolutions futures resteront simples et économiques à réaliser.')}
  </div>`
}

function actionsBlock(d: ReportData): string {
  if (!d.actions.length)
    return `<div class="all-good"><b>Aucune action requise pour le moment.</b><p class="small muted">Tous les indicateurs sont au vert. Les analyses continuent chaque jour et signaleront tout changement.</p></div>`
  const P = { urgent: { color: C.critical, label: 'Urgent' }, soon: { color: C.orange, label: 'À planifier prochainement' }, plan: { color: C.warning, label: 'À prévoir' } }
  return d.actions
    .map((a) => {
      const p = P[a.priority]
      const shown = a.apps.slice(0, 8)
      return `<div class="action" style="border-left-color:${p.color}">
        <div class="action__h">${pill(p.color, p.label)}<b>${esc(a.title)}</b></div>
        <p>${esc(a.why)}</p>
        <p class="small"><b>${esc(a.delay)}</b></p>
        <p class="small muted">Applications concernées (${a.apps.length}) : ${shown.map(esc).join(', ')}${a.apps.length > shown.length ? ` et ${a.apps.length - shown.length} autre${a.apps.length - shown.length > 1 ? 's' : ''}` : ''}</p>
      </div>`
    })
    .join('')
}

function projectsBlock(d: ReportData): string {
  if (!d.projects.length) return ''
  return `<h2>Vue par projet</h2>
  <table><thead><tr><th>Projet</th><th>Applications</th><th>État</th><th>Failles de sécurité</th><th>Fin de support</th></tr></thead><tbody>
  ${d.projects
    .map((p) => `<tr><td><b>${esc(p.name)}</b></td><td>${p.apps}</td><td>${gradePill(p.grade, p.score)}</td><td>${vulnChips(p.vulns)}</td><td>${p.eolApps ? pill(C.critical, plural(p.eolApps, 'application', 'applications')) : '<span class="good-t small">Aucune</span>'}</td></tr>`)
    .join('')}
  </tbody></table>`
}

function appsBlock(d: ReportData): string {
  const rows = d.apps
    .map((a) => {
      const support = a.support.length
        ? a.support.map((s) => `<span class="chip" style="${s.isEol ? `background:${C.critical}1f;color:${C.critical}` : ''}">${esc(s.label)} ${esc(s.version)}${s.isEol ? ' · fin de support' : ''}</span>`).join(' ')
        : '<span class="muted small">—</span>'
      const issues = a.failed ? [a.failed, ...a.issues] : a.issues
      return `<tr>
        <td><b>${esc(a.name)}</b>${a.project ? `<div class="muted small">${esc(a.project)}</div>` : ''}</td>
        <td>${gradePill(a.grade, a.score)}</td>
        <td>${vulnChips(a.vulns)}${a.possible ? `<div class="muted small">+ ${a.possible} à confirmer</div>` : ''}</td>
        <td>${support}</td>
        <td class="small">${issues.length ? `<ul class="plain">${issues.map((i) => `<li>${esc(i)}</li>`).join('')}</ul>` : '<span class="good-t">Rien à signaler</span>'}</td>
      </tr>`
    })
    .join('')
  return `<h2>État de chaque application</h2>
  <p class="muted small">Classées de la plus urgente à la moins urgente.</p>
  <table class="apps"><thead><tr><th>Application</th><th>État</th><th>Failles de sécurité</th><th>Logiciels utilisés</th><th>Points d’attention</th></tr></thead><tbody>${rows}</tbody></table>`
}

function supportBlock(d: ReportData, now: Date): string {
  const items = d.support.slice(0, 16)
  if (!items.length) return ''
  const start = new Date(now)
  start.setMonth(start.getMonth() - 12)
  const end = new Date(now)
  end.setMonth(end.getMonth() + 36)
  const span = end.getTime() - start.getTime()
  const pos = (t: number) => Math.max(0, Math.min(1, (t - start.getTime()) / span))
  const today = pos(now.getTime())
  const row = (s: SupportItem): string => {
    let bar = ''
    let note: string
    if (s.eolFrom) {
      const p = pos(new Date(s.eolFrom).getTime())
      const ml = s.monthsLeft ?? 0
      const color = s.isEol ? C.critical : ml <= 6 ? C.orange : ml <= 12 ? C.warning : C.good
      bar = `<span class="tl__bar" style="left:0;width:${(p * 100).toFixed(1)}%;background:${color}"></span><span class="tl__mark" style="left:${(p * 100).toFixed(1)}%;background:${color}"></span>`
      note = s.isEol ? `Fin de support depuis le ${fmtDate(s.eolFrom)}` : `Supporté jusqu’au ${fmtDate(s.eolFrom)} (${ml <= 0 ? 'moins d’un mois' : plural(ml, 'mois', 'mois')})`
      return tlRow(s, bar, note, color)
    }
    note = 'Pas de date de fin annoncée'
    return tlRow(s, '', note, C.unknown)
  }
  const tlRow = (s: SupportItem, bar: string, note: string, color: string) =>
    `<div class="tl__row"><div class="tl__name"><b>${esc(s.label)} ${esc(s.version)}</b><div class="muted small">${plural(s.apps.length, 'application', 'applications')}</div></div>
      <div class="tl__track"><span class="tl__today" style="left:${(today * 100).toFixed(1)}%"></span>${bar}</div>
      <div class="tl__note small" style="color:${color}">${esc(note)}</div></div>`
  return `<h2>Calendrier de fin de support</h2>
  <p class="muted small">Après sa date de fin de support, un logiciel ne reçoit plus de correctifs de sécurité de son éditeur. La barre s’arrête à cette date ; le trait gris marque aujourd’hui (échelle : 12 mois passés, 3 ans à venir).</p>
  <div class="tl">${items.map(row).join('')}</div>
  ${d.support.length > items.length ? `<p class="muted small">… et ${d.support.length - items.length} autre(s) logiciel(s) sans échéance proche.</p>` : ''}`
}

function annexBlock(annex: AnnexApp[]): string {
  if (!annex.length) return ''
  return `<div class="break"></div><h2>Annexe technique</h2>
  <p class="muted small">Détail destiné aux équipes techniques : failles connues (identifiant CVE / GHSA, gravité, composant concerné, version qui corrige) et composants en retard de version majeure.</p>
  ${annex
    .map(
      (a) => `<div class="annex"><h3>${esc(a.name)}</h3>
      ${
        a.vulns.length
          ? `<table class="compact"><thead><tr><th>Gravité</th><th>Identifiant</th><th>Composant</th><th>Corrigé en</th><th>Description</th></tr></thead><tbody>
          ${a.vulns.map((v) => `<tr><td>${pill(SEV_COLOR[v.severity], SEV_LABEL[v.severity])}${v.score !== undefined ? `<div class="muted small">CVSS ${v.score.toFixed(1)}</div>` : ''}</td><td class="mono">${esc(v.cve ?? v.id)}</td><td>${esc(v.pkg)} ${esc(v.version ?? '')}</td><td>${esc(v.fixed ?? '—')}</td><td class="small">${esc(v.summary.slice(0, 160))}</td></tr>`).join('')}
          </tbody></table>${a.moreVulns ? `<p class="muted small">… et ${a.moreVulns} autre(s) faille(s).</p>` : ''}`
          : ''
      }
      ${
        a.outdated.length
          ? `<p class="small"><b>Composants en retard d’une version majeure :</b> ${a.outdated.map((o) => `${esc(o.name)} (${esc(o.current ?? '?')} → ${esc(o.latest ?? '?')})`).join(', ')}${a.moreOutdated ? ` et ${a.moreOutdated} autre(s)` : ''}.</p>`
          : ''
      }</div>`
    )
    .join('')}`
}

function glossary(): string {
  const g: Array<[string, string]> = [
    ['Faille de sécurité (CVE)', 'Défaut d’un logiciel, publié dans une base internationale (identifiant CVE), qu’un attaquant peut exploiter. Chaque faille reçoit une gravité : critique, élevée, moyenne ou faible.'],
    ['Fin de support', 'Date à partir de laquelle l’éditeur d’un logiciel cesse de publier des correctifs, y compris de sécurité.'],
    ['Composant (dépendance)', 'Brique logicielle externe utilisée par une application (bibliothèque, framework). Une application en compte souvent des centaines.'],
    ['Version majeure', 'Grande mise à jour d’un composant, souvent plus lourde à appliquer. Un retard de version majeure complique les mises à jour.'],
    ['Failles « à confirmer »', 'Failles repérées sur des composants dont la version exacte n’est pas verrouillée dans le code : elles peuvent ne pas s’appliquer. Elles ne sont pas comptées dans le niveau de risque.']
  ]
  return `<h2>Méthode, sources et glossaire</h2>
  <p class="small"><b>Comment est calculé l’état d’une application ?</b> Un score de 0 à 100 diminue selon le nombre et la gravité des failles de sécurité confirmées, les logiciels qui ne sont plus supportés et les composants très en retard. À partir de 80 : <b>bon état</b> ; de 50 à 79 : <b>à surveiller</b> ; en dessous de 50 : <b>critique</b>. Toute faille critique classe l’application en critique.</p>
  <p class="small"><b>Niveau de risque global.</b> <i>Critique</i> : au moins une faille critique. <i>Élevé</i> : failles élevées ou logiciels non supportés. <i>Modéré</i> : failles moyennes ou retards de version majeure. <i>Faible</i> : aucun de ces points.</p>
  <p class="small"><b>Sources.</b> Failles : base OSV.dev (GitHub Security Advisories, NVD, etc.). Dernières versions : registres officiels des composants. Fins de support : endoflife.date. Seuls les noms et versions des composants sont comparés à ces bases ; le code source n’est ni copié ni transmis.</p>
  <dl>${g.map(([t, def]) => `<dt>${esc(t)}</dt><dd>${esc(def)}</dd>`).join('')}</dl>`
}

// ---------------------------------------------------------------- document

const CSS = `
@page { size: A4; margin: 14mm 14mm 18mm; }
* { box-sizing: border-box; }
html { font: 10.5pt/1.5 -apple-system, 'Segoe UI', 'Helvetica Neue', Arial, 'Noto Sans', 'DejaVu Sans', sans-serif; color: ${C.ink}; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
body { margin: 0; }
h1 { font-size: 30pt; line-height: 1.1; margin: 0 0 6px; letter-spacing: -0.02em; }
h2 { font-size: 16pt; margin: 26px 0 8px; padding-bottom: 6px; border-bottom: 2px solid ${C.accent}; break-after: avoid; }
h3 { font-size: 11.5pt; margin: 14px 0 6px; break-after: avoid; }
p { margin: 0 0 8px; }
h2 + p { break-after: avoid; }
.small { font-size: 9pt; }
.muted { color: ${C.muted}; }
.good-t { color: ${C.good}; } .bad-t { color: ${C.critical}; }
.mono { font-family: ui-monospace, 'SF Mono', Menlo, Consolas, monospace; font-size: 8.5pt; }
.break { break-before: page; }
.cover { min-height: 260mm; display: flex; flex-direction: column; justify-content: space-between; }
.brand { display: flex; align-items: center; gap: 10px; font-weight: 600; color: ${C.muted}; letter-spacing: .04em; text-transform: uppercase; font-size: 9pt; }
.brand i { width: 18px; height: 18px; border-radius: 50%; background: radial-gradient(circle at 35% 30%, #f0a98f, ${C.accent} 55%, #8d63f0); display: inline-block; }
.cover h1 { margin-top: 70px; }
.cover .client { font-size: 22pt; font-weight: 600; color: ${C.accent}; margin-bottom: 4px; }
.cover .meta { color: ${C.muted}; }
.verdict { border-radius: 16px; padding: 26px 28px; display: flex; gap: 26px; align-items: center; }
.verdict__t { font-size: 11.5pt; }
.verdict__risk { font-size: 9pt; text-transform: uppercase; letter-spacing: .08em; font-weight: 700; }
.verdict__lvl { font-size: 24pt; font-weight: 800; line-height: 1.1; margin: 2px 0 8px; }
.kpis { display: grid; grid-template-columns: repeat(4, 1fr); gap: 10px; margin: 12px 0 16px; }
.kpi { border: 1px solid ${C.line}; border-radius: 12px; padding: 12px 14px; background: #fff; }
.kpi__v { font-size: 22pt; font-weight: 800; line-height: 1.1; }
.kpi__l { font-size: 9pt; color: ${C.muted}; margin-top: 2px; }
.kpi__n { font-size: 8pt; color: ${C.muted}; margin-top: 2px; }
.cols { display: grid; grid-template-columns: 200px 1fr; gap: 22px; align-items: center; margin: 8px 0 14px; }
.legend { display: grid; gap: 5px; font-size: 9.5pt; }
.legend b { font-variant-numeric: tabular-nums; }
.dot { display: inline-block; width: 9px; height: 9px; border-radius: 50%; margin-right: 7px; }
.stack { display: flex; height: 12px; border-radius: 99px; overflow: hidden; background: ${C.line}; margin: 6px 0; }
.stack span { min-width: 3px; }
.sevrow { display: grid; grid-template-columns: 110px 40px 1fr; gap: 8px; align-items: center; font-size: 9.5pt; padding: 2px 0; }
.impacts { display: grid; grid-template-columns: 1fr 1fr; gap: 10px; }
.impact { border: 1px solid ${C.line}; border-left: 5px solid; border-radius: 10px; padding: 10px 12px; break-inside: avoid; }
.impact p { margin: 4px 0 0; font-size: 9.5pt; color: #3b4252; }
.impact__h { display: flex; justify-content: space-between; align-items: center; gap: 8px; }
.pill { display: inline-block; border: 1px solid; border-radius: 99px; padding: 1px 9px; font-size: 8.5pt; font-weight: 600; white-space: nowrap; }
.chip { display: inline-block; border-radius: 6px; padding: 1px 7px; margin: 0 2px 2px 0; font-size: 8.5pt; background: ${C.soft}; color: #3b4252; white-space: nowrap; }
.action { border: 1px solid ${C.line}; border-left: 5px solid; border-radius: 10px; padding: 10px 14px; margin-bottom: 10px; break-inside: avoid; }
.action__h { display: flex; align-items: center; gap: 10px; margin-bottom: 4px; }
.action p { margin: 3px 0; }
.all-good { border: 1px solid ${C.good}55; background: ${C.good}12; border-radius: 12px; padding: 14px 18px; }
table { width: 100%; border-collapse: collapse; margin: 6px 0 12px; }
th { text-align: left; font-size: 8pt; text-transform: uppercase; letter-spacing: .05em; color: ${C.muted}; padding: 6px 8px; border-bottom: 2px solid ${C.line}; }
td { padding: 7px 8px; border-bottom: 1px solid ${C.line}; vertical-align: top; }
thead { display: table-header-group; }
tr { break-inside: avoid; }
table.compact td { padding: 5px 8px; font-size: 9pt; }
table.apps { table-layout: fixed; }
table.apps th:nth-child(1) { width: 21%; } table.apps th:nth-child(2) { width: 15%; } table.apps th:nth-child(3) { width: 14%; }
table.apps th:nth-child(4) { width: 19%; } table.apps th:nth-child(5) { width: 31%; }
table.apps .pill { white-space: normal; text-align: center; line-height: 1.3; }
td.mono { white-space: nowrap; }
td { overflow-wrap: break-word; }
table.apps .chip { white-space: normal; }
ul.plain { margin: 0; padding-left: 14px; }
.tl__row { display: grid; grid-template-columns: 150px 1fr 190px; gap: 12px; align-items: center; padding: 6px 0; border-bottom: 1px solid ${C.line}; break-inside: avoid; }
.tl__track { position: relative; height: 12px; background: ${C.soft}; border-radius: 99px; }
.tl__bar { position: absolute; top: 0; height: 12px; border-radius: 99px 0 0 99px; opacity: .85; }
.tl__mark { position: absolute; top: -3px; width: 4px; height: 18px; margin-left: -2px; border-radius: 2px; }
.tl__today { position: absolute; top: -5px; bottom: -5px; width: 2px; background: ${C.ink}; opacity: .55; z-index: 2; }
.annex { margin-bottom: 8px; }
.annex table { break-inside: auto; }
.together { break-inside: avoid; }
dt { font-weight: 700; margin-top: 8px; font-size: 9.5pt; } dd { margin: 2px 0 0; font-size: 9pt; color: #3b4252; }
.page { padding: 0; }
`

export function renderReportHtml(d: ReportData): string {
  const c = d.counts
  const riskColor = RISK_COLOR[d.risk]
  const date = fmtDate(d.generatedAt)
  const now = new Date(d.generatedAt)
  const graveCount = c.vulns.critical + c.vulns.high
  const donutParts = (['good', 'warning', 'critical', 'unknown'] as HealthGrade[]).map((g) => ({ value: c.grades[g], color: GRADE_COLOR[g] }))
  const totalVulns = SEVS.reduce((n, s) => n + c.vulns[s], 0)

  return `<!doctype html><html lang="fr"><head><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; img-src data:">
<title>${esc(`Rapport de santé applicative — ${d.client}`)}</title><style>${CSS}</style></head><body>

<section class="cover">
  <div>
    <div class="brand"><i></i> DepWatch · Rapport de santé applicative</div>
    <h1>Santé et risques<br>${c.apps === 1 ? 'de votre application' : 'de vos applications'}</h1>
    <div class="client">${esc(d.client)}</div>
    <div class="meta">${esc(d.scopeLabel)} · Analyse du ${esc(date)}${d.preparedBy ? `<br>Préparé par ${esc(d.preparedBy)}` : ''}</div>
  </div>
  <div class="verdict" style="background:${riskColor}14;border:1px solid ${riskColor}55">
    ${donut([{ value: Math.max(d.score ?? 0, 0), color: riskColor }, { value: 100 - Math.max(d.score ?? 0, 0), color: C.line }], d.score !== undefined ? String(d.score) : '—', 'score sur 100', 170)}
    <div>
      <div class="verdict__risk" style="color:${riskColor}">Niveau de risque global</div>
      <div class="verdict__lvl" style="color:${riskColor}">${esc(RISK_LABEL[d.risk])}</div>
      <p class="verdict__t">${esc(d.verdict)}</p>
    </div>
  </div>
</section>

<div class="break"></div>
<h2 style="margin-top:0">Synthèse</h2>
<div class="kpis">
  ${kpi(String(c.analyzed), plural(c.analyzed, 'application analysée', 'applications analysées'), C.ink, c.notAnalyzed ? `${c.notAnalyzed} non analysée${c.notAnalyzed > 1 ? 's' : ''}` : `sur ${c.apps} suivie${c.apps > 1 ? 's' : ''}`)}
  ${kpi(String(graveCount), 'failles graves (critiques + élevées)', graveCount ? (c.vulns.critical ? C.critical : C.orange) : C.good, `${totalVulns} faille${totalVulns > 1 ? 's' : ''} au total`)}
  ${kpi(String(c.eolApps), plural(c.eolApps, 'application avec logiciel non supporté', 'applications avec logiciel non supporté'), c.eolApps ? C.critical : C.good)}
  ${kpi(String(c.major), plural(c.major, 'composant très en retard', 'composants très en retard'), c.major ? C.warning : C.good, `${c.outdated} mise${c.outdated > 1 ? 's' : ''} à jour disponible${c.outdated > 1 ? 's' : ''}`)}
</div>

<div class="cols">
  ${donut(donutParts, String(c.apps), plural(c.apps, 'application', 'applications'))}
  <div class="legend">
    ${(['good', 'warning', 'critical', 'unknown'] as HealthGrade[]).filter((g) => c.grades[g] > 0 || g !== 'unknown').map((g) => `<div><span class="dot" style="background:${GRADE_COLOR[g]}"></span><b>${c.grades[g]}</b> ${esc(GRADE_LABEL[g].toLowerCase())}</div>`).join('')}
  </div>
</div>

<h3>Failles de sécurité connues, par gravité</h3>
${stackBar(SEVS.map((s) => ({ value: c.vulns[s], color: SEV_COLOR[s] })))}
${SEVS.filter((s) => c.vulns[s] > 0 || s === 'critical' || s === 'high').map((s) => `<div class="sevrow"><span><span class="dot" style="background:${SEV_COLOR[s]}"></span>${esc(SEV_LABEL[s])}</span><b>${c.vulns[s]}</b><span class="muted small">${esc(SEV_ACTION[s])}</span></div>`).join('')}
${c.possible ? `<p class="muted small">+ ${c.possible} faille(s) à confirmer sur des composants dont la version exacte n’est pas verrouillée (non comptées ci-dessus).</p>` : ''}

<h3>Évolution du nombre de failles</h3>
${trendChart(d.trend)}

<div class="together">
<h2>Ce que cela signifie pour votre activité</h2>
${impactBoxes(d)}
</div>

<h2>Actions recommandées</h2>
${actionsBlock(d)}

${projectsBlock(d)}
${appsBlock(d)}
${supportBlock(d, now)}
${d.annex ? annexBlock(d.annex) : ''}
<div class="break"></div>
${glossary()}
</body></html>`
}
