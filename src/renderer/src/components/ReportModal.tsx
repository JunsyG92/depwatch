import { useState } from 'react'
import type { AppState } from '@shared/types'
import { Icon } from './icons'
import { Modal, Spinner, useToast } from './ui'

const KEY = 'depwatch.report.preparedBy'

function remembered(): string {
  try {
    return window.localStorage.getItem(KEY) ?? ''
  } catch {
    return ''
  }
}

/** Export a PDF report of the organisation (or one project), written for a non-technical reader. */
export function ReportModal({
  state,
  accountId,
  projectId,
  repoId,
  onClose
}: {
  state: AppState
  accountId: string
  projectId?: string | null
  /** Report about this repository only. */
  repoId?: string | null
  onClose: () => void
}) {
  const toast = useToast()
  const account = state.accounts.find((a) => a.id === accountId)
  const projects = state.projects.filter((p) => p.accountId === accountId).sort((a, b) => a.name.localeCompare(b.name))
  const [scope, setScope] = useState(projectId ?? '')
  const [annex, setAnnex] = useState(false)
  const [preparedBy, setPreparedBy] = useState(remembered())
  const [busy, setBusy] = useState(false)

  const single = repoId ? state.repos.find((r) => r.id === repoId) : undefined
  const repos = single ? [single] : state.repos.filter((r) => r.accountId === accountId && (!scope || r.projectId === scope))
  const analyzed = repos.filter((r) => state.status[r.id]?.summary).length

  const generate = async () => {
    setBusy(true)
    try {
      window.localStorage.setItem(KEY, preparedBy.trim())
    } catch {
      /* storage unavailable: not essential */
    }
    const r = await window.depwatch.exportReport({ accountId, projectId: single ? null : scope || null, repoId: single?.id ?? null, annex, preparedBy: preparedBy.trim() || undefined })
    setBusy(false)
    if (!r.ok) return toast(r.error, 'error')
    if (r.value.saved) {
      toast(`Rapport enregistré (${r.value.pages ?? '?'} pages)`)
      onClose()
    }
  }

  return (
    <Modal
      title={`Rapport PDF — ${single ? single.name : (account?.name ?? '')}`}
      onClose={onClose}
      footer={
        <>
          <button className="btn ghost" onClick={onClose}>
            Annuler
          </button>
          <button className="btn primary" disabled={busy || repos.length === 0} onClick={() => void generate()}>
            {busy ? <Spinner /> : <Icon name="download" />} Générer le PDF
          </button>
        </>
      }
    >
      <p className="muted small">
        Un document clair pour la direction et les équipes non techniques : niveau de risque, graphiques, actions recommandées, état de chaque
        application et calendrier de fin de support. Il s'appuie sur la dernière analyse de chaque dépôt.
      </p>
      {single && (
        <p className="small">
          Périmètre : <strong>{single.name}</strong> (cette application uniquement)
        </p>
      )}
      {!single && projects.length > 0 && (
        <label className="field">
          <span>Périmètre</span>
          <select value={scope} onChange={(e) => setScope(e.target.value)}>
            <option value="">Tout le client</option>
            {projects.map((p) => (
              <option key={p.id} value={p.id}>
                Projet : {p.name}
              </option>
            ))}
          </select>
        </label>
      )}
      <label className="field">
        <span>Préparé par (affiché en couverture, facultatif)</span>
        <input value={preparedBy} maxLength={120} placeholder="Ex. Équipe technique — Prénom Nom" onChange={(e) => setPreparedBy(e.target.value)} />
      </label>
      <label className="check">
        <input type="checkbox" checked={annex} onChange={(e) => setAnnex(e.target.checked)} />
        Ajouter l'annexe technique (liste détaillée des failles et composants, pour les équipes techniques)
      </label>
      <p className={`small ${analyzed < repos.length ? 'warn-text' : 'muted'}`}>
        {repos.length} application{repos.length > 1 ? 's' : ''} incluse{repos.length > 1 ? 's' : ''}
        {analyzed < repos.length ? ` · ${repos.length - analyzed} pas encore analysée${repos.length - analyzed > 1 ? 's' : ''} (mentionnée${repos.length - analyzed > 1 ? 's' : ''} comme telle)` : ''}.
      </p>
    </Modal>
  )
}
