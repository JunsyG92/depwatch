import { useCallback, useEffect, useState } from 'react'
import type { AppState } from '@shared/types'
import { AccountView } from './components/AccountView'
import { Overview } from './components/Overview'
import { RepoDetail } from './components/RepoDetail'
import { SettingsView } from './components/SettingsView'
import { Sidebar } from './components/Sidebar'
import { Icon } from './components/icons'
import { SearchBar } from './components/SearchBar'
import { Spinner, ToastProvider } from './components/ui'
import { prettyShortcut, relativeTime } from './lib/format'

export type View =
  | { kind: 'overview' }
  | { kind: 'account'; id: string }
  | { kind: 'repo'; id: string }
  | { kind: 'settings' }

export function App() {
  const [state, setState] = useState<AppState | null>(null)
  const [view, setView] = useState<View>({ kind: 'overview' })

  useEffect(() => {
    void window.depwatch.getState().then((r) => r.ok && setState(r.value))
    const offState = window.depwatch.onState(setState)
    const offNav = window.depwatch.onNavigate(({ repoId }) => setView(repoId ? { kind: 'repo', id: repoId } : { kind: 'overview' }))
    return () => {
      offState()
      offNav()
    }
  }, [])

  // Escape hides the window (quick look, then back to work).
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !document.querySelector('.modal-backdrop')) void window.depwatch.hideWindow()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])

  const go = useCallback((v: View) => setView(v), [])

  if (!state) return <div className="loading">Chargement…</div>

  // Fall back to the overview when the viewed item was deleted.
  let current = view
  if (view.kind === 'account' && !state.accounts.some((a) => a.id === view.id)) current = { kind: 'overview' }
  if (view.kind === 'repo' && !state.repos.some((r) => r.id === view.id)) current = { kind: 'overview' }

  const busy = Object.values(state.status).some((st) => st.busy)
  const shortcut = prettyShortcut(state.settings.shortcut, state.platform)

  return (
    <ToastProvider>
      <div className={`app platform-${state.platform}`}>
        <header className="titlebar">
          <span className="brand" aria-hidden />
          <span className="title">DepWatch</span>
          <span className="spacer" />
          <SearchBar state={state} go={go} />
          <span className="spacer" />
          {busy && (
            <span className="titlebar__status">
              <Spinner /> synchronisation…
            </span>
          )}
          <button
            className="icon-btn"
            title="Tout synchroniser (pull + analyse)"
            disabled={busy || !state.repos.length}
            onClick={() => void window.depwatch.syncAll()}
          >
            <Icon name="refresh" />
          </button>
        </header>
        <div className="layout">
          <Sidebar state={state} view={current} go={go} />
          <main className="content">
            {!state.gitAvailable && (
              <div className="banner">
                Git est introuvable sur cet ordinateur. Installez Git (git-scm.com) puis relancez DepWatch : il est nécessaire
                pour récupérer les dépôts.
              </div>
            )}
            {current.kind === 'overview' && <Overview state={state} go={go} />}
            {current.kind === 'account' && <AccountView state={state} accountId={current.id} go={go} />}
            {current.kind === 'repo' && <RepoDetail state={state} repoId={current.id} go={go} />}
            {current.kind === 'settings' && <SettingsView state={state} />}
          </main>
        </div>
        <footer className="foot">
          <span className="keys">
            {state.shortcutRegistered && (
              <span>
                <kbd>{shortcut}</kbd> afficher / masquer
              </span>
            )}
            <span>
              <kbd>Échap</kbd> masquer
            </span>
          </span>
          <span className="spacer" />
          <span>
            {state.settings.autoSync && state.nextAutoSyncAt
              ? `Prochaine analyse automatique ${relativeTime(state.nextAutoSyncAt)}`
              : 'Analyses automatiques désactivées'}
          </span>
        </footer>
      </div>
    </ToastProvider>
  )
}
