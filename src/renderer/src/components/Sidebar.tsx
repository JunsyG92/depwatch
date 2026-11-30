import { useState } from 'react'
import { worstGrade } from '@shared/health'
import type { AppState } from '@shared/types'
import type { View } from '../App'
import { Icon } from './icons'
import { GradeDot, PromptModal, useApi } from './ui'

export function Sidebar({ state, view, go }: { state: AppState; view: View; go: (v: View) => void }) {
  const api = useApi()
  const [creating, setCreating] = useState(false)

  const accountGrade = (id: string) => {
    const repos = state.repos.filter((r) => r.accountId === id)
    if (!repos.length) return 'unknown' as const
    return worstGrade(repos.map((r) => state.status[r.id]?.summary?.health.grade ?? 'unknown'))
  }

  return (
    <aside className="sidebar">
      <nav>
        <button className={`nav-item ${view.kind === 'overview' ? 'active' : ''}`} onClick={() => go({ kind: 'overview' })}>
          <Icon name="grid" /> Vue d'ensemble
        </button>
        <div className="nav-section">
          <span>Organisations</span>
          <button className="icon-btn small" title="Nouvelle organisation" onClick={() => setCreating(true)}>
            <Icon name="plus" />
          </button>
        </div>
        {state.accounts.length === 0 && <p className="muted small pad">Aucune organisation pour l'instant.</p>}
        {[...state.accounts]
          .sort((a, b) => a.name.localeCompare(b.name))
          .map((a) => {
            const count = state.repos.filter((r) => r.accountId === a.id).length
            const active =
              (view.kind === 'account' && view.id === a.id) ||
              (view.kind === 'repo' && state.repos.find((r) => r.id === view.id)?.accountId === a.id)
            return (
              <button key={a.id} className={`nav-item ${active ? 'active' : ''}`} onClick={() => go({ kind: 'account', id: a.id })}>
                <GradeDot grade={accountGrade(a.id)} />
                <span className="ellipsis">{a.name}</span>
                <span className="count">{count}</span>
              </button>
            )
          })}
      </nav>
      <div className="sidebar-footer">
        <button className={`nav-item ${view.kind === 'settings' ? 'active' : ''}`} onClick={() => go({ kind: 'settings' })}>
          <Icon name="gear" /> Réglages
        </button>
      </div>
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
    </aside>
  )
}
