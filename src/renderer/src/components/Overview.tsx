import { useState } from 'react'
import type { AppState, Severity } from '@shared/types'
import type { View } from '../App'
import { Icon } from './icons'
import { dateTime, plural, relativeTime } from '../lib/format'
import { AddRepoModal } from './AddRepoModal'
import { ProjectGroups } from './ProjectGroups'
import { Empty, PromptModal, SeverityBadge, useApi } from './ui'

export function Overview({ state, go }: { state: AppState; go: (v: View) => void }) {
  const api = useApi()
  const [creating, setCreating] = useState(false)
  const [adding, setAdding] = useState(false)
  const statuses = state.repos.map((r) => state.status[r.id])
  const totals: Record<Severity, number> = { critical: 0, high: 0, medium: 0, low: 0, unknown: 0 }
  let critical = 0
  let warning = 0
  let good = 0
  let eol = 0
  let failed = 0
  for (const s of statuses) {
    if (!s?.summary) continue
    for (const k of Object.keys(totals) as Severity[]) totals[k] += s.summary.vulns[k]
    if (s.summary.health.grade === 'critical') critical++
    else if (s.summary.health.grade === 'warning') warning++
    else good++
    eol += s.summary.eolRuntimes + s.summary.eolFrameworks
  }
  for (const s of statuses) if (s?.lastPullOk === false) failed++
  const busy = statuses.some((s) => s?.busy)

  if (!state.accounts.length)
    return (
      <div className="page">
        <Empty title="Bienvenue dans DepWatch">
          <p>
            Créez une organisation (un client, une équipe…), ajoutez-y vos dépôts GitHub ou GitLab, et DepWatch surveille chaque
            jour leurs dépendances, les versions de runtime et les failles CVE.
          </p>
          <button className="btn primary" onClick={() => setCreating(true)}>
            Créer une organisation
          </button>
        </Empty>
        {creating && (
          <PromptModal
            title="Nouvelle organisation"
            label="Nom de l'organisation / du client"
            submitLabel="Créer"
            onClose={() => setCreating(false)}
            onSubmit={async (name) => {
              const a = await api(window.depwatch.createAccount(name))
              if (a) go({ kind: 'account', id: a.id })
              return !!a
            }}
          />
        )}
      </div>
    )

  return (
    <div className="page">
      <header className="page-header">
        <div>
          <h1>Vue d'ensemble</h1>
          <p className="muted small">
            {plural(state.repos.length, 'dépôt suivi', 'dépôts suivis')} dans {plural(state.accounts.length, 'organisation', 'organisations')}
            {state.settings.autoSync && state.nextAutoSyncAt && (
              <span title={`Dernière synchro auto : ${dateTime(state.lastAutoSyncAt)}`}>
                {' '}
                · prochaine synchro auto {relativeTime(state.nextAutoSyncAt)}
              </span>
            )}
          </p>
        </div>
        <div className="header-actions">
          <button className="btn" onClick={() => setAdding(true)}>
            <Icon name="plus" /> Dépôt
          </button>
          <button className="btn primary" disabled={busy || !state.repos.length} onClick={() => void api(window.depwatch.syncAll(), 'Synchronisation lancée')}>
            {busy ? 'Synchronisation…' : <><Icon name="refresh" /> Tout synchroniser</>}
          </button>
        </div>
      </header>

      <section className="kpis">
        <div className={`kpi ${critical ? 'kpi-critical' : ''}`}>
          <div className="kpi-value">{critical}</div>
          <div className="kpi-label">dépôts critiques</div>
        </div>
        <div className={`kpi ${warning ? 'kpi-warning' : ''}`}>
          <div className="kpi-value">{warning}</div>
          <div className="kpi-label">à surveiller</div>
        </div>
        <div className="kpi kpi-good">
          <div className="kpi-value">{good}</div>
          <div className="kpi-label">en bon état</div>
        </div>
        <div className="kpi">
          <div className="kpi-value">{totals.critical + totals.high + totals.medium + totals.low + totals.unknown}</div>
          <div className="kpi-label">
            failles{' '}
            {totals.critical > 0 && <SeverityBadge severity="critical" count={totals.critical} />}{' '}
            {totals.high > 0 && <SeverityBadge severity="high" count={totals.high} />}
          </div>
        </div>
        <div className={`kpi ${eol ? 'kpi-warning' : ''}`}>
          <div className="kpi-value">{eol}</div>
          <div className="kpi-label">runtimes / frameworks en fin de vie</div>
        </div>
        {failed > 0 && (
          <div className="kpi kpi-critical">
            <div className="kpi-value">{failed}</div>
            <div className="kpi-label">pulls en échec</div>
          </div>
        )}
      </section>

      {[...state.accounts]
        .sort((a, b) => a.name.localeCompare(b.name))
        .map((a) => {
          const repos = state.repos.filter((r) => r.accountId === a.id)
          return (
            <section key={a.id} className="card">
              <div className="card-header">
                <button className="link-btn h3" onClick={() => go({ kind: 'account', id: a.id })}>
                  {a.name}
                </button>
                <span className="muted small">{plural(repos.length, 'dépôt', 'dépôts')}</span>
              </div>
              {repos.length ? <ProjectGroups state={state} accountId={a.id} go={go} editable={false} /> : <p className="muted small pad">Aucun dépôt.</p>}
            </section>
          )
        })}
      {adding && <AddRepoModal state={state} onClose={() => setAdding(false)} />}
    </div>
  )
}
