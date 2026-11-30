import type { AppState, RepoConfig } from '@shared/types'
import type { View } from '../App'
import { Icon } from './icons'
import { dateTime, relativeTime } from '../lib/format'
import { GradeBadge, GradeDot, Spinner, VulnCounts, useApi } from './ui'

const STALE_MS = 26 * 60 * 60 * 1000

export function RepoTable({ state, repos, go, showAccount }: { state: AppState; repos: RepoConfig[]; go: (v: View) => void; showAccount?: boolean }) {
  const api = useApi()
  const order = { critical: 0, warning: 1, unknown: 2, good: 3 }
  const sorted = [...repos].sort((a, b) => {
    const ga = state.status[a.id]?.summary?.health
    const gb = state.status[b.id]?.summary?.health
    return order[ga?.grade ?? 'unknown'] - order[gb?.grade ?? 'unknown'] || (ga?.score ?? 101) - (gb?.score ?? 101) || a.name.localeCompare(b.name)
  })
  return (
    <table className="table repos">
      <thead>
        <tr>
          <th>Dépôt</th>
          <th>Santé</th>
          <th>Failles</th>
          <th>Dépendances</th>
          <th>Runtimes</th>
          <th>Dernier pull</th>
          <th />
        </tr>
      </thead>
      <tbody>
        {sorted.map((r) => {
          const st = state.status[r.id]
          const s = st?.summary
          const stale = !st?.lastPullAt || Date.now() - new Date(st.lastPullAt).getTime() > STALE_MS
          const account = state.accounts.find((a) => a.id === r.accountId)
          return (
            <tr key={r.id} className="clickable" onClick={() => go({ kind: 'repo', id: r.id })}>
              <td>
                <div className="repo-name">
                  <GradeDot grade={s?.health.grade ?? 'unknown'} busy={!!st?.busy} />
                  <div>
                    <div className="strong">{r.name}</div>
                    <div className="muted small">
                      {showAccount && account ? `${account.name} · ` : ''}
                      <span className="branch"><Icon name="branch" /> {r.branch ?? st?.resolvedBranch ?? 'par défaut'}</span>
                    </div>
                  </div>
                </div>
              </td>
              <td>{s ? <GradeBadge grade={s.health.grade} score={s.health.score} /> : <span className="muted small">—</span>}</td>
              <td>
                {s ? <VulnCounts vulns={s.vulns} /> : '—'}
                {s && s.possibleVulns > 0 && (
                  <div className="small warn-text" title="Versions estimées (pas de lockfile)">
                    + {s.possibleVulns} possibles
                  </div>
                )}
              </td>
              <td className="small">
                {s ? (
                  <>
                    {s.direct} directes
                    {s.outdated > 0 && <span className="muted"> · {s.outdated} à mettre à jour</span>}
                    {s.majorOutdated > 0 && <span className="warn-text"> ({s.majorOutdated} majeures)</span>}
                  </>
                ) : (
                  '—'
                )}
              </td>
              <td className="small">
                <RuntimeChips state={state} repoId={r.id} />
              </td>
              <td className="small" title={dateTime(st?.lastPullAt)}>
                {st?.busy ? (
                  <span className="busy">
                    <Spinner /> {st.busy === 'pulling' ? 'Pull…' : 'Analyse…'}
                  </span>
                ) : st?.lastPullOk === false ? (
                  <span className="danger-text" title={st.lastPullError}>
                    Échec · {relativeTime(st.lastPullAt)}
                  </span>
                ) : (
                  <span className={stale ? 'warn-text' : ''}>{relativeTime(st?.lastPullAt)}</span>
                )}
              </td>
              <td className="actions">
                <button
                  className="btn small"
                  disabled={!!st?.busy}
                  title="Pull de la branche et nouvelle analyse"
                  onClick={(e) => {
                    e.stopPropagation()
                    void api(window.depwatch.syncRepo(r.id))
                  }}
                >
                  <Icon name="refresh" /> Pull
                </button>
              </td>
            </tr>
          )
        })}
      </tbody>
    </table>
  )
}

function RuntimeChips({ state, repoId }: { state: AppState; repoId: string }) {
  const items = state.status[repoId]?.headline ?? []
  if (!items.length) return <span className="muted">—</span>
  return (
    <span className="chips">
      {items.slice(0, 5).map((h) => (
        <span
          key={`${h.kind}${h.label}${h.version}`}
          className={`chip ${h.eol ? 'chip-danger' : ''} ${h.kind === 'framework' ? 'chip-fw' : ''}`}
          title={h.eol ? 'Fin de vie : plus de correctifs de sécurité' : undefined}
        >
          {h.label} {h.version}
          {h.eol ? ' · EOL' : ''}
        </span>
      ))}
    </span>
  )
}
