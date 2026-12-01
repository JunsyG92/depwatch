import { useMemo, useState } from 'react'
import type { AppState, BulkAddResult, RemoteRepo } from '@shared/types'
import { relativeTime } from '../lib/format'
import { looksLikeRepoUrl } from './AddRepoModal'
import { Modal, Spinner, useApi, useToast } from './ui'

const MAX_ROWS = 400

/** Split a pasted text into distinct URLs (newlines, spaces, commas or semicolons). */
export function parseUrlList(text: string): { valid: string[]; invalid: string[] } {
  const items = [...new Set(text.split(/[\s,;]+/).map((s) => s.trim()).filter(Boolean))]
  return { valid: items.filter(looksLikeRepoUrl), invalid: items.filter((s) => !looksLikeRepoUrl(s)) }
}

type Tab = 'org' | 'list'
type Dest = 'none' | 'existing' | 'new'

/** Follow many repositories at once: pick them from a GitHub organisation / GitLab group, or paste a list of URLs. */
export function ImportReposModal({
  state,
  accountId,
  projectId,
  onClose
}: {
  state: AppState
  accountId: string
  projectId?: string | null
  onClose: () => void
}) {
  const api = useApi()
  const toast = useToast()
  const projects = state.projects.filter((p) => p.accountId === accountId).sort((a, b) => a.name.localeCompare(b.name))
  const account = state.accounts.find((a) => a.id === accountId)

  const [tab, setTab] = useState<Tab>('org')
  const [owner, setOwner] = useState('')
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [repos, setRepos] = useState<RemoteRepo[] | null>(null)
  const [q, setQ] = useState('')
  const [showArchived, setShowArchived] = useState(false)
  const [showForks, setShowForks] = useState(true)
  const [selected, setSelected] = useState<Set<string>>(new Set())
  const [text, setText] = useState('')
  const [dest, setDest] = useState<Dest>(projectId ? 'existing' : projects.length ? 'none' : 'new')
  const [destProject, setDestProject] = useState(projectId ?? projects[0]?.id ?? '')
  const [newName, setNewName] = useState('')
  const [busy, setBusy] = useState(false)
  const [result, setResult] = useState<BulkAddResult | null>(null)

  const list = async () => {
    if (!owner.trim() || loading) return
    setLoading(true)
    setError(null)
    setRepos(null)
    setSelected(new Set())
    const r = await window.depwatch.listRemote(accountId, owner.trim())
    setLoading(false)
    if (r.ok) setRepos(r.value)
    else setError(r.error)
  }

  const visible = useMemo(() => {
    const w = q.trim().toLowerCase().split(/\s+/).filter(Boolean)
    return (repos ?? []).filter(
      (r) =>
        (showArchived || !r.archived) &&
        (showForks || !r.fork) &&
        w.every((x) => r.name.toLowerCase().includes(x) || (r.description ?? '').toLowerCase().includes(x))
    )
  }, [repos, q, showArchived, showForks])
  const selectable = visible.filter((r) => !r.tracked)
  const allSelected = selectable.length > 0 && selectable.every((r) => selected.has(r.url))

  const toggleAll = () => {
    const next = new Set(selected)
    if (allSelected) for (const r of selectable) next.delete(r.url)
    else for (const r of selectable) next.add(r.url)
    setSelected(next)
  }

  const pasted = useMemo(() => parseUrlList(text), [text])
  const urls = tab === 'org' ? [...selected] : pasted.valid
  const destOk = dest !== 'new' || newName.trim().length > 0

  const submit = async () => {
    if (!urls.length || !destOk) return
    setBusy(true)
    const res = await api(
      window.depwatch.addRepos({
        accountId,
        projectId: dest === 'existing' ? destProject || null : null,
        newProjectName: dest === 'new' ? newName.trim() : undefined,
        urls
      })
    )
    setBusy(false)
    if (!res) return
    toast(`${res.added} dépôt${res.added > 1 ? 's' : ''} ajouté${res.added > 1 ? 's' : ''} : pull et analyse en cours (en file d'attente)…`)
    if (res.skipped.length) setResult(res)
    else onClose()
  }

  if (result)
    return (
      <Modal title="Import terminé" wide onClose={onClose} footer={<button className="btn primary" onClick={onClose}>Fermer</button>}>
        <p>
          <strong>{result.added}</strong> dépôt(s) ajouté(s), <strong>{result.skipped.length}</strong> ignoré(s) :
        </p>
        <ul className="files import__skipped">
          {result.skipped.map((s) => (
            <li key={s.url} className="small">
              <code>{s.url}</code> <span className="muted">— {s.reason}</span>
            </li>
          ))}
        </ul>
      </Modal>
    )

  return (
    <Modal
      title={`Importer des dépôts${account ? ` — ${account.name}` : ''}`}
      wide
      onClose={onClose}
      footer={
        <>
          <span className="muted small import__count">
            {urls.length} dépôt{urls.length > 1 ? 's' : ''} à ajouter
          </span>
          <button className="btn ghost" onClick={onClose}>
            Annuler
          </button>
          <button className="btn primary" disabled={!urls.length || !destOk || busy} onClick={() => void submit()}>
            {busy && <Spinner />} Ajouter {urls.length || ''} dépôt{urls.length > 1 ? 's' : ''}
          </button>
        </>
      }
    >
      <div className="tabs import__tabs">
        <button className={tab === 'org' ? 'active' : ''} onClick={() => setTab('org')}>
          Depuis une organisation / un groupe
        </button>
        <button className={tab === 'list' ? 'active' : ''} onClick={() => setTab('list')}>
          Coller une liste d'URL
        </button>
      </div>

      {tab === 'org' ? (
        <>
          <div className="token-form">
            <input
              autoFocus
              placeholder="https://github.com/mon-organisation  ·  https://gitlab.com/mon-groupe  ·  ou juste le nom GitHub"
              value={owner}
              onChange={(e) => setOwner(e.target.value)}
              onKeyDown={(e) => e.key === 'Enter' && void list()}
            />
            <button className="btn primary" disabled={!owner.trim() || loading} onClick={() => void list()}>
              {loading ? <Spinner /> : null} Lister
            </button>
          </div>
          <p className="muted small">
            Les dépôts privés apparaissent si un jeton est enregistré pour ce serveur (Réglages). Les sous-groupes GitLab sont inclus.
          </p>
          {error && <div className="banner">{error}</div>}
          {repos && (
            <>
              <div className="filters">
                <input placeholder={`Filtrer ${repos.length} dépôts…`} value={q} onChange={(e) => setQ(e.target.value)} />
                <label className="check">
                  <input type="checkbox" checked={showArchived} onChange={(e) => setShowArchived(e.target.checked)} />
                  archivés
                </label>
                <label className="check">
                  <input type="checkbox" checked={showForks} onChange={(e) => setShowForks(e.target.checked)} />
                  forks
                </label>
              </div>
              <div className="import__bar">
                <label className="check">
                  <input type="checkbox" checked={allSelected} disabled={!selectable.length} onChange={toggleAll} />
                  Tout sélectionner ({selectable.length})
                </label>
                <span className="muted small">
                  {visible.length} affichés · {repos.filter((r) => r.tracked).length} déjà suivis
                </span>
              </div>
              <div className="import__list">
                {visible.length === 0 && <p className="muted small pad">Aucun dépôt ne correspond.</p>}
                {visible.slice(0, MAX_ROWS).map((r) => (
                  <label key={r.url} className={`import__row ${r.tracked ? 'is-tracked' : ''}`}>
                    <input
                      type="checkbox"
                      disabled={r.tracked}
                      checked={r.tracked || selected.has(r.url)}
                      onChange={(e) => {
                        const next = new Set(selected)
                        if (e.target.checked) next.add(r.url)
                        else next.delete(r.url)
                        setSelected(next)
                      }}
                    />
                    <span className="import__name">
                      <span className="strong ellipsis">{r.name}</span>
                      {r.description && <span className="muted small ellipsis">{r.description}</span>}
                    </span>
                    <span className="chips">
                      {r.private && <span className="chip">privé</span>}
                      {r.archived && <span className="chip">archivé</span>}
                      {r.fork && <span className="chip">fork</span>}
                      {r.language && <span className="chip">{r.language}</span>}
                      {r.tracked && <span className="chip chip-ok">déjà suivi</span>}
                    </span>
                    <span className="muted small import__date">{relativeTime(r.pushedAt)}</span>
                  </label>
                ))}
                {visible.length > MAX_ROWS && <p className="muted small pad">Seuls les {MAX_ROWS} premiers sont affichés : affinez le filtre.</p>}
              </div>
            </>
          )}
        </>
      ) : (
        <>
          <label className="field">
            <span>Une URL par ligne (ou séparées par des espaces / virgules)</span>
            <textarea
              className="import__text"
              rows={9}
              placeholder={'https://github.com/acme/api\nhttps://github.com/acme/front\ngit@gitlab.com:groupe/projet.git'}
              value={text}
              onChange={(e) => setText(e.target.value)}
            />
          </label>
          <p className="small">
            <strong>{pasted.valid.length}</strong> URL valide{pasted.valid.length > 1 ? 's' : ''}
            {pasted.invalid.length > 0 && (
              <span className="warn-text">
                {' '}
                · {pasted.invalid.length} ignorée{pasted.invalid.length > 1 ? 's' : ''} ({pasted.invalid.slice(0, 3).join(', ')}
                {pasted.invalid.length > 3 ? '…' : ''})
              </span>
            )}
          </p>
        </>
      )}

      <div className="import__dest">
        <div className="strong small">Ranger dans un projet</div>
        <div className="row">
          <select value={dest} onChange={(e) => setDest(e.target.value as Dest)}>
            <option value="none">Sans projet</option>
            {projects.length > 0 && <option value="existing">Projet existant…</option>}
            <option value="new">Nouveau projet…</option>
          </select>
          {dest === 'existing' && (
            <select value={destProject} onChange={(e) => setDestProject(e.target.value)}>
              {projects.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </select>
          )}
          {dest === 'new' && <input placeholder="Nom du projet" value={newName} maxLength={120} onChange={(e) => setNewName(e.target.value)} />}
        </div>
      </div>
    </Modal>
  )
}
