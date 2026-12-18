import { useEffect, useMemo, useState } from 'react'
import { ECOSYSTEMS, type AnalysisReport, type AppState, type EolInfo } from '@shared/types'
import { RUNTIME_LABEL } from '@shared/health'
import type { View } from '../App'
import { Icon } from './icons'
import { DEFAULT_FILTER, type DepFilter, depWorstSeverity, filterDeps, vulnRows } from '../lib/deps'
import { dateOnly, dateTime, plural, relativeTime } from '../lib/format'
import { Deploy } from './Deploy'
import { ReportModal } from './ReportModal'
import { ConfirmModal, Empty, GradeBadge, PromptModal, SeverityBadge, Spinner, UpdateBadge, VulnCounts, useApi } from './ui'

type Tab = 'vulns' | 'deps' | 'runtimes' | 'files' | 'deploy'

const SOURCE_LABEL = {
  lockfile: 'version verrouillée (lockfile)',
  exact: 'version fixée dans le manifeste',
  range: 'borne basse de la contrainte (pas de lockfile)',
  unknown: 'version inconnue'
} as const

export function RepoDetail({ state, repoId, go }: { state: AppState; repoId: string; go: (v: View) => void }) {
  const api = useApi()
  const repo = state.repos.find((r) => r.id === repoId)
  const st = state.status[repoId]
  const [report, setReport] = useState<AnalysisReport | undefined>()
  const [tab, setTab] = useState<Tab>('vulns')
  const [filter, setFilter] = useState<DepFilter>(DEFAULT_FILTER)
  const [modal, setModal] = useState<'branch' | 'delete' | 'report' | null>(null)

  // Reload the report whenever a new analysis finished.
  useEffect(() => {
    let alive = true
    void window.depwatch.getReport(repoId).then((r) => alive && r.ok && setReport(r.value))
    return () => {
      alive = false
    }
  }, [repoId, st?.lastScanAt])

  useEffect(() => {
    setTab('vulns')
    setFilter(DEFAULT_FILTER)
  }, [repoId])

  const vulnList = useMemo(() => (report ? vulnRows(report.dependencies, report.vulnerabilities) : []), [report])
  const deps = useMemo(() => (report ? filterDeps(report.dependencies, report.vulnerabilities, filter) : []), [report, filter])
  const ecosystems = useMemo(() => ECOSYSTEMS.filter((e) => report?.dependencies.some((d) => d.ecosystem === e)), [report])

  if (!repo) return null
  const account = state.accounts.find((a) => a.id === repo.accountId)
  const project = state.projects.find((p) => p.id === repo.projectId)
  const accountProjects = state.projects.filter((p) => p.accountId === repo.accountId).sort((a, b) => a.name.localeCompare(b.name))
  const s = report?.summary
  const web = webUrl(repo.url)

  return (
    <div className="page">
      <div className="crumbs small">
        <button className="link-btn" onClick={() => go({ kind: 'account', id: repo.accountId })}>
          {account?.name}
        </button>{' '}
        {project && (
          <>
            / <span>{project.name}</span>{' '}
          </>
        )}
        / <span>{repo.name}</span>
      </div>
      <header className="page-header">
        <div>
          <h1 className="row">
            {repo.name} {s && <GradeBadge grade={s.health.grade} score={s.health.score} />}
          </h1>
          <div className="meta small">
            <span className="branch"><Icon name="branch" /> {repo.branch ?? `${st?.resolvedBranch ?? '…'} (défaut)`}</span>
            {st?.commit && (
              <span title={st.commit.message}>
                commit <code>{st.commit.sha.slice(0, 8)}</code> du {dateTime(st.commit.date)} par {st.commit.author}
              </span>
            )}
            <span title={dateTime(st?.lastPullAt)}>
              dernier pull : <strong>{relativeTime(st?.lastPullAt)}</strong>
            </span>
            {st?.lastScanAt && <span title={dateTime(st.lastScanAt)}>analysé {relativeTime(st.lastScanAt)}</span>}
            {accountProjects.length > 0 && (
              <label className="inline-select">
                Projet
                <select
                  value={repo.projectId ?? ''}
                  onChange={(e) => void api(window.depwatch.updateRepo(repoId, { projectId: e.target.value || null }), 'Projet mis à jour')}
                >
                  <option value="">Sans projet</option>
                  {accountProjects.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name}
                    </option>
                  ))}
                </select>
              </label>
            )}
            {web && (
              <button className="link-btn" onClick={() => void window.depwatch.openExternal(web)}>
                ouvrir sur {repo.provider === 'gitlab' ? 'GitLab' : repo.provider === 'github' ? 'GitHub' : repo.host} <Icon name="external" />
              </button>
            )}
          </div>
        </div>
        <div className="header-actions">
          <button className="btn" disabled={!report} title={report ? 'Rapport PDF de cette application' : 'Disponible après la première analyse'} onClick={() => setModal('report')}>
            <Icon name="file" /> Rapport PDF
          </button>
          <button className="btn ghost" onClick={() => setModal('branch')}>
            Changer de branche
          </button>
          <button className="btn ghost danger-text" onClick={() => setModal('delete')}>
            Retirer
          </button>
          <button className="btn primary" disabled={!!st?.busy} onClick={() => void api(window.depwatch.syncRepo(repoId))}>
            {st?.busy ? (
              <>
                <Spinner /> {st.busy === 'pulling' ? 'Pull en cours…' : 'Analyse…'}
              </>
            ) : (
              <><Icon name="refresh" /> Pull maintenant</>
            )}
          </button>
        </div>
      </header>

      {st?.lastPullOk === false && (
        <div className="banner danger">
          Dernier pull en échec ({relativeTime(st.lastPullAt)}) : {st.lastPullError}{' '}
          {/jeton/i.test(st.lastPullError ?? '') && (
            <button className="link-btn" onClick={() => go({ kind: 'settings' })}>
              Ajouter un jeton
            </button>
          )}
          {st.commit && ' — l’analyse porte sur la dernière version récupérée.'}
        </div>
      )}
      {st?.scanError && <div className="banner danger">Analyse en échec : {st.scanError}</div>}

      {!report ? (
        <Empty title={st?.busy ? 'Première analyse en cours…' : 'Pas encore analysé'}>
          {st?.busy ? <Spinner /> : <p>Lancez un pull pour analyser ce dépôt.</p>}
        </Empty>
      ) : (
        <>
          <section className="kpis">
            <div className="kpi">
              <div className="kpi-value">{vulnList.length - (report.summary.possibleVulns ?? 0)}</div>
              <div className="kpi-label">
                failles <VulnCounts vulns={report.summary.vulns} />
                {report.summary.possibleVulns > 0 && <span className="warn-text">+ {report.summary.possibleVulns} possibles</span>}
              </div>
            </div>
            <div className="kpi">
              <div className="kpi-value">{report.summary.direct}</div>
              <div className="kpi-label">dépendances directes ({report.summary.dependencies} au total)</div>
            </div>
            <div className={`kpi ${report.summary.majorOutdated ? 'kpi-warning' : ''}`}>
              <div className="kpi-value">{report.summary.outdated}</div>
              <div className="kpi-label">à mettre à jour, dont {report.summary.majorOutdated} majeures</div>
            </div>
            <div className={`kpi ${report.summary.eolRuntimes + report.summary.eolFrameworks ? 'kpi-critical' : ''}`}>
              <div className="kpi-value">{report.summary.eolRuntimes + report.summary.eolFrameworks}</div>
              <div className="kpi-label">runtime / framework en fin de vie</div>
            </div>
          </section>
          {report.summary.health.reasons.length > 0 && (
            <p className="muted small">Score : {report.summary.health.reasons.join(' · ')}</p>
          )}

          <RuntimeStrip report={report} onMore={() => setTab('runtimes')} />

          <div className="tabs">
            <button className={tab === 'vulns' ? 'active' : ''} onClick={() => setTab('vulns')}>
              Failles ({vulnList.length})
            </button>
            <button className={tab === 'deps' ? 'active' : ''} onClick={() => setTab('deps')}>
              Dépendances ({report.summary.direct})
            </button>
            <button className={tab === 'runtimes' ? 'active' : ''} onClick={() => setTab('runtimes')}>
              Runtimes & frameworks ({report.runtimes.length + report.frameworks.length})
            </button>
            <button className={tab === 'deploy' ? 'active' : ''} onClick={() => setTab('deploy')}>
              Déploiement
            </button>
            <button className={tab === 'files' ? 'active' : ''} onClick={() => setTab('files')}>
              Fichiers analysés ({report.manifests.length}){report.warnings.length ? ' ⚠' : ''}
            </button>
          </div>

          {tab === 'vulns' &&
            (vulnList.length === 0 ? (
              <Empty title="Aucune faille connue">
                <p className="muted">
                  Aucune vulnérabilité référencée par OSV.dev (GitHub Advisories, NVD, PyPA, RustSec, Go…) pour les versions
                  utilisées.
                </p>
              </Empty>
            ) : (
              <table className="table">
                <thead>
                  <tr>
                    <th>Gravité</th>
                    <th>Identifiant</th>
                    <th>Description</th>
                    <th>Paquet concerné</th>
                    <th>Corrigé en</th>
                  </tr>
                </thead>
                <tbody>
                  {vulnList.map(({ vuln, packages, possible }) => (
                    <tr key={vuln.id} className={possible ? 'possible' : ''}>
                      <td>
                        <SeverityBadge severity={vuln.severity} />
                        {possible && (
                          <div className="small warn-text" title="Pas de lockfile : la version réellement installée est peut-être déjà corrigée">
                            possible
                          </div>
                        )}
                        {vuln.score !== undefined && <div className="muted small">CVSS {vuln.score.toFixed(1)}</div>}
                      </td>
                      <td className="nowrap">
                        <button className="link-btn" onClick={() => void window.depwatch.openExternal(vuln.url)}>
                          {vuln.cve ?? vuln.id}
                        </button>
                        {vuln.cve && <div className="muted small">{vuln.id}</div>}
                        <div className="muted small">{dateOnly(vuln.published)}</div>
                      </td>
                      <td>{vuln.summary || <span className="muted">—</span>}</td>
                      <td>
                        {packages.map((p) => (
                          <div key={`${p.name}${p.version}`} className="small">
                            <strong>{p.name}</strong> {p.version}
                            {p.estimated ? ' ≈' : ''}
                            <span className="muted"> · {p.direct ? 'directe' : 'transitive'}</span>
                          </div>
                        ))}
                      </td>
                      <td className="small">
                        {[...new Set(packages.flatMap((p) => p.fixed))].join(', ') || <span className="muted">pas de correctif</span>}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            ))}

          {tab === 'deps' && (
            <>
              <div className="filters">
                <input
                  placeholder="Rechercher un paquet…"
                  value={filter.query}
                  onChange={(e) => setFilter({ ...filter, query: e.target.value })}
                />
                <select value={filter.ecosystem} onChange={(e) => setFilter({ ...filter, ecosystem: e.target.value as DepFilter['ecosystem'] })}>
                  <option value="all">Tous les écosystèmes</option>
                  {ecosystems.map((e) => (
                    <option key={e} value={e}>
                      {e}
                    </option>
                  ))}
                </select>
                <select value={filter.only} onChange={(e) => setFilter({ ...filter, only: e.target.value as DepFilter['only'] })}>
                  <option value="all">Toutes</option>
                  <option value="outdated">À mettre à jour</option>
                  <option value="major">Retard majeur</option>
                  <option value="vulnerable">Vulnérables</option>
                </select>
                <label className="check">
                  <input type="checkbox" checked={filter.transitive} onChange={(e) => setFilter({ ...filter, transitive: e.target.checked })} />
                  inclure les transitives
                </label>
                <label className="check">
                  <input type="checkbox" checked={filter.dev} onChange={(e) => setFilter({ ...filter, dev: e.target.checked })} />
                  dépendances de dev
                </label>
                <span className="muted small">{plural(deps.length, 'paquet', 'paquets')}</span>
              </div>
              <table className="table deps">
                <thead>
                  <tr>
                    <th>Paquet</th>
                    <th>Écosystème</th>
                    <th>Contrainte</th>
                    <th>Version actuelle</th>
                    <th>Dernière version</th>
                    <th>Écart</th>
                    <th>Failles</th>
                  </tr>
                </thead>
                <tbody>
                  {deps.slice(0, 1500).map((d) => {
                    const worst = depWorstSeverity(d, report.vulnerabilities)
                    return (
                      <tr key={`${d.ecosystem}${d.name}${d.version}${d.manifest}`}>
                        <td>
                          <div className="strong">{d.name}</div>
                          <div className="muted small">
                            {d.manifest}
                            {d.dev ? ' · dev' : ''}
                            {!d.direct ? ' · transitive' : ''}
                          </div>
                        </td>
                        <td className="small">{d.ecosystem}</td>
                        <td className="small mono">{d.declared ?? '—'}</td>
                        <td className="mono" title={SOURCE_LABEL[d.versionSource]}>
                          {d.version ?? '?'}
                          {d.versionSource === 'range' && <span className="muted small"> ≈</span>}
                        </td>
                        <td className="mono">{d.direct ? (d.latest ?? '—') : <span className="muted">—</span>}</td>
                        <td>{d.direct ? <UpdateBadge type={d.updateType} /> : null}</td>
                        <td>
                          {worst ? (
                            <button className="link-btn" onClick={() => setTab('vulns')} title={d.vulns.join(', ')}>
                              <SeverityBadge severity={worst} count={d.vulns.length} />
                            </button>
                          ) : (
                            <span className="muted small">—</span>
                          )}
                        </td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>
              {deps.length > 1500 && <p className="muted small">Affichage limité aux 1500 premiers paquets ; affinez la recherche.</p>}
              <p className="muted small">
                ≈ : pas de lockfile, la version affichée est la borne basse de la contrainte du manifeste.
              </p>
            </>
          )}

          {tab === 'runtimes' && <RuntimesTab report={report} />}

          {tab === 'deploy' && <Deploy state={state} repoId={repoId} go={go} />}

          {tab === 'files' && (
            <div className="card pad">
              <h3>Manifestes analysés</h3>
              {report.manifests.length ? (
                <ul className="files">
                  {report.manifests.map((m) => (
                    <li key={m} className="mono small">
                      {m}
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="muted">
                  Aucun manifeste reconnu (npm, Composer, pip/Poetry/uv, Maven, Gradle, Go, Bundler, Cargo, NuGet).
                </p>
              )}
              {report.warnings.length > 0 && (
                <>
                  <h3>Avertissements</h3>
                  <ul className="files">
                    {report.warnings.map((w) => (
                      <li key={w} className="small warn-text">
                        {w}
                      </li>
                    ))}
                  </ul>
                </>
              )}
            </div>
          )}
        </>
      )}

      {modal === 'branch' && (
        <PromptModal
          title="Branche suivie"
          label="Nom de la branche (vide = branche par défaut du dépôt)"
          initial={repo.branch ?? ''}
          submitLabel="Enregistrer et puller"
          onClose={() => setModal(null)}
          onSubmit={async (b) => (await api(window.depwatch.updateRepo(repoId, { branch: b || null }))) !== undefined}
        />
      )}
      {modal === 'report' && <ReportModal state={state} accountId={repo.accountId} repoId={repoId} onClose={() => setModal(null)} />}
      {modal === 'delete' && (
        <ConfirmModal
          title="Retirer le dépôt"
          message={`${repo.name} ne sera plus suivi et sa copie locale sera supprimée. Le dépôt distant n'est pas touché.`}
          confirmLabel="Retirer"
          onClose={() => setModal(null)}
          onConfirm={async () => {
            await api(window.depwatch.deleteRepo(repoId))
            go({ kind: 'account', id: repo.accountId })
          }}
        />
      )}
    </div>
  )
}

function webUrl(url: string): string | undefined {
  const m = /^(?:https:\/\/|ssh:\/\/[^@]+@|[\w.-]+@)([\w.-]+)(?::\d+)?[/:](.+?)(?:\.git)?$/.exec(url)
  return m ? `https://${m[1]}/${m[2]}` : undefined
}

function eolText(eol: EolInfo | undefined): { text: string; cls: string } {
  if (!eol || eol.cycle === undefined) return { text: 'cycle non reconnu', cls: 'muted' }
  if (eol.isEol) return { text: `fin de vie depuis le ${dateOnly(eol.eolFrom)}`, cls: 'danger-text' }
  if (eol.eolFrom) {
    const days = (new Date(eol.eolFrom).getTime() - Date.now()) / 86400000
    return { text: `supporté jusqu'au ${dateOnly(eol.eolFrom)}`, cls: days < 180 ? 'warn-text' : 'good-text' }
  }
  return { text: eol.isMaintained === false ? 'non maintenu' : 'supporté', cls: eol.isMaintained === false ? 'warn-text' : 'good-text' }
}

function RuntimeStrip({ report, onMore }: { report: AnalysisReport; onMore: () => void }) {
  const items = [
    ...uniqueBy(report.runtimes, (r) => `${r.kind}:${r.eol?.cycle ?? r.declared}`).map((r) => ({
      key: `r${r.kind}${r.declared}${r.source}`,
      label: RUNTIME_LABEL[r.kind],
      version: r.eol?.cycle ?? r.declared,
      eol: r.eol
    })),
    ...uniqueBy(report.frameworks, (f) => `${f.product}:${f.version}`).map((f) => ({
      key: `f${f.product}${f.version}`,
      label: f.name,
      version: f.version,
      eol: f.eol
    }))
  ]
  if (!items.length) return null
  return (
    <div className="runtime-strip">
      {items.slice(0, 8).map((i) => {
        const e = eolText(i.eol)
        return (
          <button key={i.key} className={`runtime-card ${i.eol?.isEol ? 'eol' : ''}`} onClick={onMore}>
            <div className="strong">
              {i.label} {i.version}
            </div>
            <div className={`small ${e.cls}`}>{e.text}</div>
            {i.eol?.latest && <div className="muted small">dernière : {i.eol.latest}</div>}
          </button>
        )
      })}
    </div>
  )
}

function RuntimesTab({ report }: { report: AnalysisReport }) {
  if (!report.runtimes.length && !report.frameworks.length)
    return (
      <Empty title="Aucun runtime détecté">
        <p className="muted">
          DepWatch lit engines/.nvmrc, composer.json (php), requires-python/.python-version, pom.xml/build.gradle (Java), go.mod,
          .ruby-version, global.json/csproj, .tool-versions et les images FROM des Dockerfile.
        </p>
      </Empty>
    )
  return (
    <table className="table">
      <thead>
        <tr>
          <th>Runtime / framework</th>
          <th>Version déclarée</th>
          <th>Source</th>
          <th>Cycle</th>
          <th>Support</th>
          <th>Dernier correctif du cycle</th>
          <th>Dernière version</th>
        </tr>
      </thead>
      <tbody>
        {report.runtimes.map((r) => {
          const e = eolText(r.eol)
          return (
            <tr key={`${r.kind}${r.declared}${r.source}`}>
              <td className="strong">{RUNTIME_LABEL[r.kind]}</td>
              <td className="mono">{r.declared}</td>
              <td className="small muted">{r.source}</td>
              <td>{r.eol?.cycle ?? '—'}</td>
              <td className={`small ${e.cls}`}>{e.text}</td>
              <td className="mono">{r.eol?.latestInCycle ?? '—'}</td>
              <td className="mono">{r.eol?.latest ?? '—'}</td>
            </tr>
          )
        })}
        {report.frameworks.map((f) => {
          const e = eolText(f.eol)
          return (
            <tr key={`${f.product}${f.version}${f.manifest}`}>
              <td className="strong">{f.name}</td>
              <td className="mono">{f.version}</td>
              <td className="small muted">{f.manifest}</td>
              <td>{f.eol?.cycle ?? '—'}</td>
              <td className={`small ${e.cls}`}>{e.text}</td>
              <td className="mono">{f.eol?.latestInCycle ?? '—'}</td>
              <td className="mono">{f.eol?.latest ?? '—'}</td>
            </tr>
          )
        })}
      </tbody>
    </table>
  )
}

function uniqueBy<T>(items: T[], key: (t: T) => string): T[] {
  const seen = new Set<string>()
  return items.filter((i) => {
    const k = key(i)
    if (seen.has(k)) return false
    seen.add(k)
    return true
  })
}

