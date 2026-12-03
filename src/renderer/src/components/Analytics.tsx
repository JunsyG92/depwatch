import { useMemo } from 'react'
import type { AppState, HealthGrade, Severity } from '@shared/types'
import type { View } from '../App'
import { type TrendPoint, accountAnalytics, totalVulns } from '@shared/analytics'
import { dateOnly, plural } from '../lib/format'
import { Icon } from './icons'
import { GradeBadge, GradeDot, SeverityBadge } from './ui'

const SEV: Severity[] = ['critical', 'high', 'medium', 'low', 'unknown']
const GRADES: Array<{ g: HealthGrade; label: string }> = [
  { g: 'good', label: 'Bon état' },
  { g: 'warning', label: 'À surveiller' },
  { g: 'critical', label: 'Critique' },
  { g: 'unknown', label: 'Non analysé' }
]

function StackBar({ parts }: { parts: Array<{ value: number; cls: string; title: string }> }) {
  const total = parts.reduce((n, p) => n + p.value, 0)
  if (!total) return <div className="stack stack--empty" />
  return (
    <div className="stack">
      {parts
        .filter((p) => p.value > 0)
        .map((p) => (
          <span key={p.title} className={`stack__seg ${p.cls}`} style={{ flexGrow: p.value }} title={`${p.title} : ${p.value}`} />
        ))}
    </div>
  )
}

/** Small SVG line chart of a daily series. */
function Sparkline({ points, pick, label, color }: { points: TrendPoint[]; pick: (p: TrendPoint) => number; label: string; color: string }) {
  if (points.length < 2)
    return <p className="muted small">L'historique se construit au fil des analyses quotidiennes ({points.length ? '1 jour' : 'aucun jour'} pour l'instant).</p>
  const w = 260
  const h = 56
  const vals = points.map(pick)
  const max = Math.max(...vals, 1)
  const min = Math.min(...vals, 0)
  const x = (i: number) => (i / (points.length - 1)) * (w - 8) + 4
  const y = (v: number) => h - 6 - ((v - min) / (max - min || 1)) * (h - 12)
  const d = vals.map((v, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)} ${y(v).toFixed(1)}`).join(' ')
  const first = vals[0]!
  const last = vals[vals.length - 1]!
  return (
    <div>
      <svg viewBox={`0 0 ${w} ${h}`} className="spark" role="img" aria-label={label}>
        <path d={d} fill="none" stroke={color} strokeWidth="2" strokeLinejoin="round" strokeLinecap="round" />
        <circle cx={x(vals.length - 1)} cy={y(last)} r="3" fill={color} />
      </svg>
      <div className="muted small">
        {dateOnly(points[0]!.date)} → {dateOnly(points[points.length - 1]!.date)} ·{' '}
        <strong className={last > first ? 'warn-text' : last < first ? 'good-text' : ''}>
          {first} → {last}
        </strong>
      </div>
    </div>
  )
}

export function Analytics({ state, accountId, go }: { state: AppState; accountId: string; go: (v: View) => void }) {
  const a = useMemo(() => accountAnalytics(state, accountId), [state, accountId])
  const o = a.overall
  if (!o.repos) return null
  const total = totalVulns(o.vulns)
  const hasProjects = a.projects.some((p) => p.project)

  return (
    <section className="analytics">
      <h3 className="section-title">Analyse du client</h3>
      <div className="kpis">
        <div className={`kpi ${o.grade === 'critical' ? 'kpi-critical' : o.grade === 'warning' ? 'kpi-warning' : 'kpi-good'}`}>
          <div className="kpi-value">{o.avgScore ?? '—'}</div>
          <div className="kpi-label">
            santé moyenne /100 {o.analyzed > 0 && <GradeBadge grade={o.grade} />}
          </div>
        </div>
        <div className="kpi">
          <div className="kpi-value">
            {o.analyzed}
            <span className="muted small"> / {o.repos}</span>
          </div>
          <div className="kpi-label">dépôts analysés</div>
        </div>
        <div className={`kpi ${o.vulns.critical ? 'kpi-critical' : ''}`}>
          <div className="kpi-value">{total}</div>
          <div className="kpi-label">
            failles confirmées
            {o.possible > 0 && <span className="warn-text">+ {o.possible} possibles</span>}
          </div>
        </div>
        <div className={`kpi ${o.major ? 'kpi-warning' : ''}`}>
          <div className="kpi-value">{o.outdated}</div>
          <div className="kpi-label">
            dépendances à mettre à jour, dont {o.major} majeures
          </div>
        </div>
        <div className={`kpi ${o.eol ? 'kpi-critical' : ''}`}>
          <div className="kpi-value">{o.eol}</div>
          <div className="kpi-label">runtime / framework en fin de vie</div>
        </div>
        <div className={`kpi ${o.attention ? 'kpi-warning' : ''}`}>
          <div className="kpi-value">{o.attention}</div>
          <div className="kpi-label">
            pull en retard ou en échec ({o.stale} en retard, {o.failed} en échec)
          </div>
        </div>
      </div>

      <div className="analytics__grid">
        <div className="card pad">
          <h3>Répartition</h3>
          <div className="small muted">Santé des dépôts</div>
          <StackBar parts={GRADES.map(({ g, label }) => ({ value: o.grades[g], cls: `seg-${g}`, title: label }))} />
          <div className="legend">
            {GRADES.filter(({ g }) => o.grades[g] > 0).map(({ g, label }) => (
              <span key={g}>
                <GradeDot grade={g} /> {label} {o.grades[g]}
              </span>
            ))}
          </div>
          <div className="small muted spaced">Failles par gravité</div>
          <StackBar parts={SEV.map((s) => ({ value: o.vulns[s], cls: `sev-seg-${s}`, title: s }))} />
          <div className="legend">
            {total === 0 ? <span className="good-text">Aucune faille connue</span> : SEV.filter((s) => o.vulns[s] > 0).map((s) => <SeverityBadge key={s} severity={s} count={o.vulns[s]} />)}
          </div>
        </div>

        <div className="card pad">
          <h3>Évolution (30 derniers jours)</h3>
          <div className="small muted">Failles confirmées</div>
          <Sparkline points={a.trend} pick={(p) => p.vulns} label="Évolution du nombre de failles" color="var(--err)" />
          <div className="small muted spaced">Score de santé moyen</div>
          <Sparkline points={a.trend} pick={(p) => p.score} label="Évolution du score de santé" color="var(--ok)" />
        </div>

        <div className="card pad">
          <h3>À traiter en priorité</h3>
          {a.priorities.length === 0 ? (
            <p className="muted small">Rien d'urgent : aucun dépôt critique ou à surveiller.</p>
          ) : (
            <ul className="prio">
              {a.priorities.map((p) => (
                <li key={p.repo.id}>
                  <button className="link-btn" onClick={() => go({ kind: 'repo', id: p.repo.id })}>
                    {p.repo.name}
                  </button>
                  <span className="chips">
                    {p.critical > 0 && <SeverityBadge severity="critical" count={p.critical} />}
                    {p.high > 0 && <SeverityBadge severity="high" count={p.high} />}
                  </span>
                  <GradeBadge grade={p.grade} score={p.score} />
                </li>
              ))}
            </ul>
          )}
          {a.eol.length > 0 && (
            <>
              <div className="small muted spaced">En fin de vie</div>
              <ul className="prio">
                {a.eol.slice(0, 6).map((e) => (
                  <li key={`${e.repo.id}${e.label}${e.version}`}>
                    <button className="link-btn" onClick={() => go({ kind: 'repo', id: e.repo.id })}>
                      {e.repo.name}
                    </button>
                    <span className="chip chip-danger">
                      {e.label} {e.version}
                    </span>
                  </li>
                ))}
              </ul>
            </>
          )}
        </div>
      </div>

      {hasProjects && (
        <div className="card">
          <div className="card-header">
            <span className="h3">Par projet</span>
            <span className="muted small">{plural(a.projects.filter((p) => p.project).length, 'projet', 'projets')}</span>
          </div>
          <table className="table">
            <thead>
              <tr>
                <th>Projet</th>
                <th>Santé</th>
                <th>Failles</th>
                <th>Évolution failles</th>
                <th>Dépendances à jour</th>
                <th>Fin de vie</th>
                <th>Pull</th>
              </tr>
            </thead>
            <tbody>
              {a.projects.map(({ project, rollup: r, trend: t }) => (
                <tr key={project?.id ?? 'none'}>
                  <td>
                    <div className="row">
                      <Icon name="folder" />
                      <span className="strong">{project?.name ?? 'Sans projet'}</span>
                    </div>
                    <div className="muted small">{plural(r.repos, 'dépôt', 'dépôts')}</div>
                  </td>
                  <td>{r.analyzed ? <GradeBadge grade={r.grade} score={r.avgScore} /> : <span className="muted small">—</span>}</td>
                  <td>
                    <StackBar parts={SEV.map((s) => ({ value: r.vulns[s], cls: `sev-seg-${s}`, title: s }))} />
                    <div className="small muted">{totalVulns(r.vulns)} confirmées{r.possible ? ` · ${r.possible} possibles` : ''}</div>
                  </td>
                  <td className="small">
                    {t.length >= 2 ? (
                      <TrendDelta first={t[0]!.vulns} last={t[t.length - 1]!.vulns} />
                    ) : (
                      <span className="muted">—</span>
                    )}
                  </td>
                  <td className="small">
                    {r.direct ? `${Math.round(((r.direct - r.outdated) / r.direct) * 100)} %` : '—'}
                    <div className="muted">{r.outdated} à mettre à jour · {r.major} majeures</div>
                  </td>
                  <td className="small">{r.eol ? <span className="danger-text">{r.eol}</span> : <span className="muted">0</span>}</td>
                  <td className="small">{r.stale + r.failed ? <span className="warn-text">{r.stale} en retard · {r.failed} en échec</span> : <span className="muted">à jour</span>}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  )
}

function TrendDelta({ first, last }: { first: number; last: number }) {
  const d = last - first
  if (d === 0) return <span className="muted">stable ({last})</span>
  return (
    <span className={d > 0 ? 'danger-text' : 'good-text'}>
      {d > 0 ? '▲' : '▼'} {Math.abs(d)} ({first} → {last})
    </span>
  )
}
