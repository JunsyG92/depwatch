import { useCallback, useEffect, useMemo, useState } from 'react'
import type { AppState, DeployInfo, DeployRun, WorkflowInput } from '@shared/types'
import type { View } from '../App'
import { dateTime, relativeTime } from '../lib/format'
import { Icon } from './icons'
import { Modal, Spinner, useApi, useToast } from './ui'

const RUN_LABEL: Record<string, { text: string; cls: string }> = {
  success: { text: 'Réussi', cls: 'grade-good' },
  failure: { text: 'Échec', cls: 'grade-critical' },
  cancelled: { text: 'Annulé', cls: '' },
  skipped: { text: 'Ignoré', cls: '' },
  timed_out: { text: 'Délai dépassé', cls: 'grade-critical' },
  action_required: { text: 'Action requise', cls: 'grade-warning' }
}

function runState(r: DeployRun): { text: string; cls: string } {
  if (r.status !== 'completed') return { text: r.status === 'queued' || r.status === 'waiting' ? 'En attente' : 'En cours', cls: 'grade-warning' }
  return RUN_LABEL[r.conclusion ?? ''] ?? { text: r.conclusion ?? '—', cls: '' }
}

/** Start a GitHub Actions workflow (workflow_dispatch) on a chosen branch or tag, and follow its runs. */
export function Deploy({ state, repoId, go }: { state: AppState; repoId: string; go: (v: View) => void }) {
  const api = useApi()
  const toast = useToast()
  const repo = state.repos.find((r) => r.id === repoId)
  const [info, setInfo] = useState<DeployInfo | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [workflowId, setWorkflowId] = useState<number | null>(null)
  const [refKind, setRefKind] = useState<'branch' | 'tag'>('branch')
  const [ref, setRef] = useState('')
  const [inputs, setInputs] = useState<WorkflowInput[] | null>(null)
  const [values, setValues] = useState<Record<string, string>>({})
  const [runs, setRuns] = useState<DeployRun[]>([])
  const [confirm, setConfirm] = useState(false)
  const [sending, setSending] = useState(false)

  const isGithub = repo?.provider === 'github'

  // Workflows + branches/tags.
  useEffect(() => {
    if (!isGithub) return
    let alive = true
    setInfo(null)
    setError(null)
    void window.depwatch.deployInfo(repoId).then((r) => {
      if (!alive) return
      if (!r.ok) return setError(r.error)
      setInfo(r.value)
      const first = r.value.workflows.find((w) => w.dispatchable)
      setWorkflowId(first?.id ?? null)
      setRef(repo?.branch ?? r.value.defaultBranch ?? r.value.branches[0] ?? '')
    })
    return () => {
      alive = false
    }
  }, [repoId, isGithub, repo?.branch])

  const workflow = info?.workflows.find((w) => w.id === workflowId)

  // Inputs of the chosen workflow, read at the chosen ref.
  useEffect(() => {
    if (!workflow || !ref) return setInputs(null)
    let alive = true
    void window.depwatch.deployInputs(repoId, workflow.path, ref).then((r) => {
      if (!alive) return
      if (!r.ok) {
        setInputs([])
        return toast(r.error, 'error')
      }
      setInputs(r.value)
      setValues(Object.fromEntries(r.value.map((i) => [i.name, i.default ?? (i.type === 'boolean' ? 'false' : i.type === 'choice' ? (i.options?.[0] ?? '') : '')])))
    })
    return () => {
      alive = false
    }
  }, [repoId, workflow?.path, ref]) // eslint-disable-line react-hooks/exhaustive-deps

  const loadRuns = useCallback(async () => {
    if (!isGithub) return
    const r = await window.depwatch.deployRuns(repoId, workflowId ?? undefined)
    if (r.ok) setRuns(r.value)
  }, [repoId, workflowId, isGithub])

  const active = runs.some((r) => r.status !== 'completed')
  useEffect(() => {
    if (!info) return
    void loadRuns()
    // Poll while something is running; slowly otherwise.
    const t = setInterval(() => void loadRuns(), active ? 8000 : 60000)
    return () => clearInterval(t)
  }, [info, loadRuns, active])

  const refs = useMemo(() => (refKind === 'branch' ? (info?.branches ?? []) : (info?.tags ?? [])), [info, refKind])
  const missing = (inputs ?? []).filter((i) => i.required && !values[i.name]?.trim())

  if (!repo) return null
  if (!isGithub)
    return (
      <div className="card pad">
        <h3>Déploiement</h3>
        <p className="muted">
          Le déclenchement de workflows est disponible pour les dépôts <strong>GitHub</strong> (GitHub Actions). Les pipelines GitLab CI ne sont pas encore pris
          en charge.
        </p>
      </div>
    )

  const run = async () => {
    if (!workflow) return
    setSending(true)
    const ok = await api(window.depwatch.deployRun(repoId, { workflowId: workflow.id, ref, inputs: values }), 'Workflow déclenché')
    setSending(false)
    setConfirm(false)
    if (ok !== undefined) setTimeout(() => void loadRuns(), 3000)
  }

  return (
    <div>
      {error ? (
        <div className="banner">
          {error}{' '}
          {/jeton|droit/i.test(error) && (
            <button className="link-btn" onClick={() => go({ kind: 'settings' })}>
              Réglages › Jetons d'accès
            </button>
          )}
        </div>
      ) : !info ? (
        <p className="muted">
          <Spinner /> Lecture des workflows du dépôt…
        </p>
      ) : (
        <div className="card pad deploy">
          <h3>Déclencher un workflow</h3>
          {info.workflows.filter((w) => w.dispatchable).length === 0 ? (
            <p className="muted">
              Aucun workflow ne peut être lancé à la main. Ajoutez le déclencheur <code>workflow_dispatch:</code> dans la section <code>on:</code> du fichier du
              workflow de déploiement (dans <code>.github/workflows/</code>), puis revenez ici.
            </p>
          ) : (
            <>
              <div className="deploy__row">
                <label className="field">
                  <span>Workflow</span>
                  <select value={workflowId ?? ''} onChange={(e) => setWorkflowId(Number(e.target.value))}>
                    {info.workflows
                      .filter((w) => w.dispatchable)
                      .map((w) => (
                        <option key={w.id} value={w.id}>
                          {w.name} ({w.path.replace('.github/workflows/', '')})
                        </option>
                      ))}
                  </select>
                </label>
                <label className="field">
                  <span>Source</span>
                  <select
                    value={refKind}
                    onChange={(e) => {
                      const k = e.target.value as 'branch' | 'tag'
                      setRefKind(k)
                      setRef((k === 'branch' ? info.branches : info.tags)[0] ?? '')
                    }}
                  >
                    <option value="branch">Branche</option>
                    <option value="tag" disabled={info.tags.length === 0}>
                      Tag {info.tags.length === 0 ? '(aucun)' : ''}
                    </option>
                  </select>
                </label>
                <label className="field">
                  <span>{refKind === 'branch' ? 'Branche' : 'Tag'}</span>
                  <select value={ref} onChange={(e) => setRef(e.target.value)}>
                    {refs.map((b) => (
                      <option key={b} value={b}>
                        {b}
                        {b === info.defaultBranch ? ' (défaut)' : ''}
                      </option>
                    ))}
                  </select>
                </label>
              </div>

              {inputs === null ? (
                <p className="muted small">
                  <Spinner /> Lecture des paramètres…
                </p>
              ) : (
                inputs.length > 0 && (
                  <div className="deploy__inputs">
                    {inputs.map((i) => (
                      <label key={i.name} className={i.type === 'boolean' ? 'checkbox' : 'field'}>
                        {i.type === 'boolean' ? (
                          <>
                            <input type="checkbox" checked={values[i.name] === 'true'} onChange={(e) => setValues({ ...values, [i.name]: String(e.target.checked) })} />
                            <span>
                              {i.name}
                              {i.description && <span className="muted small"> — {i.description}</span>}
                            </span>
                          </>
                        ) : (
                          <>
                            <span>
                              {i.name}
                              {i.required && <span className="danger-text"> *</span>}
                              {i.description && <span className="muted small"> — {i.description}</span>}
                            </span>
                            {i.type === 'choice' ? (
                              <select value={values[i.name] ?? ''} onChange={(e) => setValues({ ...values, [i.name]: e.target.value })}>
                                {(i.options ?? []).map((o) => (
                                  <option key={o} value={o}>
                                    {o}
                                  </option>
                                ))}
                              </select>
                            ) : (
                              <input
                                type={i.type === 'number' ? 'number' : 'text'}
                                value={values[i.name] ?? ''}
                                onChange={(e) => setValues({ ...values, [i.name]: e.target.value })}
                              />
                            )}
                          </>
                        )}
                      </label>
                    ))}
                  </div>
                )
              )}
              <div className="row">
                <button className="btn primary" disabled={!ref || !workflow || inputs === null || missing.length > 0} onClick={() => setConfirm(true)}>
                  <Icon name="rocket" /> Lancer…
                </button>
                {missing.length > 0 && <span className="muted small">Paramètre obligatoire : {missing.map((m) => m.name).join(', ')}</span>}
              </div>
            </>
          )}
        </div>
      )}

      {info && (
        <div className="card">
          <div className="card-header">
            <span className="h3">Dernières exécutions</span>
            <span className="muted small">{workflow ? workflow.name : 'tous les workflows'}</span>
            <span className="spacer" />
            <button className="icon-btn small" title="Actualiser" onClick={() => void loadRuns()}>
              <Icon name="refresh" />
            </button>
          </div>
          {runs.length === 0 ? (
            <p className="muted small pad">Aucune exécution récente.</p>
          ) : (
            <table className="table compact">
              <tbody>
                {runs.map((r) => {
                  const s = runState(r)
                  return (
                    <tr key={r.id}>
                      <td>
                        <span className={`badge ${s.cls}`}>
                          {r.status !== 'completed' && <Spinner />} {s.text}
                        </span>
                      </td>
                      <td>
                        <span className="strong">{r.name}</span> <span className="muted small">#{r.number}</span>
                      </td>
                      <td className="small">
                        <span className="branch">
                          <Icon name="branch" /> {r.branch}
                        </span>
                      </td>
                      <td className="small muted">{r.event === 'workflow_dispatch' ? 'manuel' : r.event}{r.actor ? ` · ${r.actor}` : ''}</td>
                      <td className="small muted" title={dateTime(r.createdAt)}>
                        {relativeTime(r.createdAt)}
                      </td>
                      <td className="actions">
                        <button className="link-btn" onClick={() => void window.depwatch.openExternal(r.url)}>
                          Voir <Icon name="external" />
                        </button>
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          )}
        </div>
      )}

      {confirm && workflow && (
        <Modal
          title="Confirmer le déploiement"
          onClose={() => setConfirm(false)}
          footer={
            <>
              <button className="btn ghost" onClick={() => setConfirm(false)}>
                Annuler
              </button>
              <button className="btn primary" disabled={sending} onClick={() => void run()}>
                {sending ? <Spinner /> : <Icon name="rocket" />} Déclencher le workflow
              </button>
            </>
          }
        >
          <p>
            Lancer <strong>{workflow.name}</strong> sur <code>{repo.name}</code>, {refKind === 'branch' ? 'branche' : 'tag'} <code>{ref}</code> ?
          </p>
          {Object.keys(values).length > 0 && (
            <ul className="files">
              {Object.entries(values).map(([k, v]) => (
                <li key={k} className="small">
                  <strong>{k}</strong> = <code>{v === '' ? '(vide)' : v}</code>
                </li>
              ))}
            </ul>
          )}
          <p className="muted small">Le workflow s'exécute sur GitHub avec les droits et secrets du dépôt : selon sa configuration, cela peut déployer en production.</p>
        </Modal>
      )}
    </div>
  )
}
