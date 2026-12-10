import { useEffect, useRef, useState } from 'react'
import type { AppState, BranchList } from '@shared/types'
import { Modal, Spinner, useApi, useToast } from './ui'

/** Same rules as the main process, for instant feedback. */
export function looksLikeRepoUrl(url: string): boolean {
  return /^(?:https?:\/\/|ssh:\/\/)?(?:[\w.-]+@)?[\w-]+(?:\.[\w-]+)+(?::\d+)?[/:][^\s/]+\/[^\s]+$/.test(url.trim())
}

function hostOf(url: string): string | undefined {
  const u = url.trim()
  return /^(?:[\w+.-]+:\/\/)?(?:[^@/\s]+@)?([\w-]+(?:\.[\w-]+)+)/.exec(u)?.[1]?.toLowerCase()
}

export function AddRepoModal({
  state,
  accountId,
  projectId,
  onClose
}: {
  state: AppState
  accountId?: string
  projectId?: string | null
  onClose: () => void
}) {
  const api = useApi()
  const toast = useToast()
  const [account, setAccount] = useState(accountId ?? state.accounts[0]?.id ?? '')
  const [project, setProject] = useState(projectId ?? '')
  const [token, setToken] = useState('')
  const [url, setUrl] = useState('')
  const [branches, setBranches] = useState<BranchList | null>(null)
  const [branch, setBranch] = useState('')
  const [loading, setLoading] = useState(false)
  const [branchError, setBranchError] = useState<string | null>(null)
  const ref = useRef<HTMLInputElement>(null)
  useEffect(() => ref.current?.focus(), [])

  const loadBranches = async () => {
    if (!looksLikeRepoUrl(url)) return
    setLoading(true)
    setBranchError(null)
    const r = await window.depwatch.listBranches(url)
    setLoading(false)
    if (r.ok) {
      setBranches(r.value)
      if (branch && !r.value.branches.includes(branch)) setBranch('')
    } else {
      setBranches(null)
      setBranchError(r.error)
    }
  }

  const host = hostOf(url)
  const needsToken = !!branchError && /jeton|privé|Accès refusé/i.test(branchError) && !/^(git@|ssh:)/.test(url.trim())
  const projects = state.projects.filter((p) => p.accountId === account).sort((a, b) => a.name.localeCompare(b.name))

  const saveTokenAndRetry = async () => {
    if (!host || !token.trim()) return
    const ok = await api(window.depwatch.setToken(host, token.trim()), `Jeton enregistré pour ${host}`)
    if (ok === undefined) return
    setToken('')
    await loadBranches()
  }

  const submit = async () => {
    if (!account || !looksLikeRepoUrl(url)) return
    const repo = await api(
      window.depwatch.addRepo({ accountId: account, projectId: projects.some((p) => p.id === project) ? project : null, url, branch: branch || null })
    )
    if (repo) {
      toast(`${repo.name} ajouté : premier pull et analyse en cours…`)
      onClose()
    }
  }

  return (
    <Modal
      title="Ajouter un dépôt"
      onClose={onClose}
      footer={
        <>
          <button className="btn ghost" onClick={onClose}>
            Annuler
          </button>
          <button className="btn primary" disabled={!account || !looksLikeRepoUrl(url)} onClick={() => void submit()}>
            Ajouter et analyser
          </button>
        </>
      }
    >
      {!accountId && (
        <label className="field">
          <span>Organisation</span>
          <select
            value={account}
            onChange={(e) => {
              setAccount(e.target.value)
              setProject('')
            }}
          >
            {state.accounts.map((a) => (
              <option key={a.id} value={a.id}>
                {a.name}
              </option>
            ))}
          </select>
        </label>
      )}
      {projects.length > 0 && (
        <label className="field">
          <span>Projet</span>
          <select value={project} onChange={(e) => setProject(e.target.value)}>
            <option value="">Sans projet</option>
            {projects.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </select>
        </label>
      )}
      <label className="field">
        <span>URL du dépôt</span>
        <input
          ref={ref}
          placeholder="https://github.com/organisation/projet ou https://gitlab.com/groupe/projet"
          value={url}
          onChange={(e) => {
            setUrl(e.target.value)
            setBranches(null)
            setBranchError(null)
          }}
          onBlur={() => void loadBranches()}
          onKeyDown={(e) => e.key === 'Enter' && void loadBranches()}
        />
        <small className="muted">HTTPS (jeton optionnel dans les Réglages) ou SSH (git@…, via votre agent SSH).</small>
      </label>
      <label className="field">
        <span>
          Branche suivie {loading && <Spinner />}
          {!branches && !loading && looksLikeRepoUrl(url) && (
            <button className="link-btn small" onClick={() => void loadBranches()}>
              charger les branches
            </button>
          )}
        </span>
        {branches ? (
          <select value={branch} onChange={(e) => setBranch(e.target.value)}>
            <option value="">Branche par défaut ({branches.defaultBranch ?? '?'})</option>
            {branches.branches.map((b) => (
              <option key={b} value={b}>
                {b}
              </option>
            ))}
          </select>
        ) : (
          <input placeholder="vide = branche par défaut (main, master…)" value={branch} onChange={(e) => setBranch(e.target.value)} />
        )}
        {branchError && <small className="danger-text">{branchError}</small>}
      </label>
      {needsToken && host && (
        <div className="token-box">
          <div className="strong small">Jeton d'accès pour {host}</div>
          <p className="muted small">
            Dépôt privé : collez un jeton en lecture seule ({host.includes('gitlab') ? 'GitLab : portée read_repository' : 'GitHub : token fine-grained, « Contents : Read-only »'}). Il est chiffré
            avec le trousseau du système et réutilisé pour tous les dépôts de {host}.
          </p>
          <div className="token-form">
            <input
              type="password"
              autoComplete="off"
              placeholder="jeton"
              value={token}
              onChange={(e) => setToken(e.target.value)}
              onKeyDown={(e) => e.key === 'Enter' && void saveTokenAndRetry()}
            />
            <button className="btn primary" disabled={!token.trim()} onClick={() => void saveTokenAndRetry()}>
              Enregistrer et réessayer
            </button>
          </div>
          {!host.includes('gitlab') && (
            <p className="muted small">
              Ou, si GitHub CLI est installé : lancez <code>gh auth login</code> dans un terminal, puis{' '}
              <button
                className="link-btn"
                onClick={async () => {
                  await window.depwatch.ghRefresh()
                  await loadBranches()
                }}
              >
                réessayez
              </button>
              {state.settings.useGhCli ? '' : ' (activez d’abord « Utiliser GitHub CLI » dans les Réglages)'}.
            </p>
          )}
        </div>
      )}
      <p className="muted small">
        DepWatch ne télécharge que les fichiers de dépendances (package.json, composer.lock, pom.xml…) de la branche choisie, puis
        refait un pull chaque jour.
      </p>
    </Modal>
  )
}
